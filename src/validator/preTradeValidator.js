/**
 * Pre-Trade Validator
 * Comprehensive safety checks before executing any trading action
 */

import { logger } from '../utils/logger.js';
import { adjustPricePrecision, validatePricePrecision, getTickSize } from '../indicators/ta.js';
import { 
  isSymbolAllowed, 
  validatePositionSize, 
  getRiskTier, 
  calculatePortfolioRisk 
} from '../config/riskTiers.js';

export class PreTradeValidator {
  constructor(config, asterdexClient) {
    this.config = config;
    this.asterdexClient = asterdexClient;
    this.positionCache = new Map();
    this.lastCacheUpdate = 0;
    this.cacheTimeout = 5000; // 5 seconds
  }

  /**
   * Validate a place order action
   * @param {Object} action - Place order action
   * @returns {Promise<Object>} Validation result
   */
  async validatePlaceOrder(action) {
    try {
      const { symbol, side, allocation_percentage, leverage, entry, limit_price, stop_loss, take_profit } = action;
      
      logger.info(`Validating place order for ${symbol} ${side}`);
      
      // Step 1: Symbol whitelist validation
      const symbolValidation = this.validateSymbolWhitelist(symbol);
      if (!symbolValidation.isValid) {
        return symbolValidation;
      }
      
      // Step 2: Basic parameter validation
      const basicValidation = this.validateBasicParameters(action);
      if (!basicValidation.isValid) {
        return basicValidation;
      }
      
      // Step 3: Risk tier validation
      const riskTierValidation = await this.validateRiskTierConstraints(action);
      if (!riskTierValidation.isValid) {
        return riskTierValidation;
      }
      
      // Step 4: Risk validation
      const riskValidation = await this.validateRiskLimits(action);
      if (!riskValidation.isValid) {
        return riskValidation;
      }
      
      // Step 5: Position exclusivity validation
      const exclusivityValidation = await this.validatePositionExclusivity(symbol, side);
      if (!exclusivityValidation.isValid) {
        return exclusivityValidation;
      }
      
      // Step 6: Liquidation safety validation
      const liquidationValidation = await this.validateLiquidationSafety(action);
      if (!liquidationValidation.isValid) {
        return liquidationValidation;
      }
      
      // Step 7: Direction sanity validation
      const directionValidation = this.validateDirectionSanity(action);
      if (!directionValidation.isValid) {
        return directionValidation;
      }
      
      // All validations passed
      logger.info(`Place order validation passed for ${symbol} ${side}`);
      return {
        isValid: true,
        action: 'place_order',
        symbol: symbol,
        side: side,
        reason: 'All safety checks passed'
      };
      
    } catch (error) {
      logger.error(`Error validating place order for ${action.symbol}:`, error);
      return {
        isValid: false,
        action: 'place_order',
        symbol: action.symbol,
        error: error.message,
        reason: 'Validation error'
      };
    }
  }

  /**
   * Validate symbol whitelist
   * @param {string} symbol - Trading symbol
   * @returns {Object} Validation result
   */
  validateSymbolWhitelist(symbol) {
    if (!isSymbolAllowed(symbol)) {
      return {
        isValid: false,
        reason: 'Symbol not allowed',
        details: `Symbol ${symbol} is not in the allowed trading list. Allowed symbols: BTCUSDT, ETHUSDT, SOLUSDT, ASTERUSDT, BNBUSDT`
      };
    }
    
    return {
      isValid: true,
      reason: 'Symbol allowed'
    };
  }

  /**
   * Validate leverage against volatility-based ranges
   * @param {string} symbol - Trading symbol
   * @param {number} leverage - Leverage value
   * @returns {Object} Validation result
   */
  validateLeverageRange(symbol, leverage) {
    if (typeof leverage !== 'number') {
      return {
        isValid: false,
        reason: 'Invalid leverage type',
        details: 'Leverage must be a number'
      };
    }

    const tier = getRiskTier(symbol);
    if (!tier) {
      return {
        isValid: false,
        reason: 'Symbol not found in risk tiers',
        details: `Symbol ${symbol} not found in risk tier configuration`
      };
    }

    if (leverage < tier.minLeverage || leverage > tier.maxLeverage) {
      return {
        isValid: false,
        reason: 'Leverage out of range',
        details: `Leverage ${leverage} is outside the allowed range ${tier.minLeverage}x-${tier.maxLeverage}x for ${symbol}`
      };
    }

    return { isValid: true };
  }

  /**
   * Validate risk tier constraints
   * @param {Object} action - Action to validate
   * @returns {Promise<Object>} Validation result
   */
  async validateRiskTierConstraints(action) {
    try {
      const { symbol, qty, leverage, entry, limit_price, stop_loss, confidence } = action;
      
      // Convert BUY/SELL to market for price fetching (like in basic validation)
      const entryType = entry === 'BUY' || entry === 'SELL' ? 'market' : entry;
      
      // Get entry price
      const entryPrice = entryType === 'market' ? await this.getCurrentPrice(symbol) : limit_price;
      
      if (!entryPrice || entryPrice <= 0) {
        return {
          isValid: false,
          reason: 'Invalid entry price for risk tier validation',
          details: 'Could not determine valid entry price'
        };
      }
      
      // Get account value
      const accountInfo = await this.asterdexClient.getAccountInfo();
      const accountValue = accountInfo.accountValue || this.config.ACCOUNT_VALUE_USD;
      
      // Validate position size against risk tier constraints
      const positionValidation = validatePositionSize(
        symbol, 
        qty, 
        accountValue, 
        entryPrice, 
        stop_loss, 
        leverage, 
        confidence || 0.5
      );
      
      if (!positionValidation.isValid) {
        return {
          isValid: false,
          reason: positionValidation.reason,
          details: positionValidation.details,
          maxSize: positionValidation.maxSize,
          allocationUsed: positionValidation.allocationUsed
        };
      }
      
      // Check portfolio risk
      const currentPositions = await this.getCachedPositions();
      const portfolioRisk = calculatePortfolioRisk(currentPositions, accountValue);
      
      // Add the new position to portfolio risk calculation
      const newPosition = {
        symbol: symbol,
        size: qty,
        entryPrice: entryPrice,
        stopLoss: stop_loss
      };
      const updatedPositions = [...currentPositions, newPosition];
      const updatedPortfolioRisk = calculatePortfolioRisk(updatedPositions, accountValue);
      
      if (!updatedPortfolioRisk.isWithinLimits) {
        return {
          isValid: false,
          reason: 'Portfolio risk limit exceeded',
          details: `Adding this position would exceed portfolio risk limits. Current risk: ${portfolioRisk.riskPercentage.toFixed(2)}%, Allocation: ${portfolioRisk.allocationPercentage.toFixed(2)}%`,
          currentRisk: portfolioRisk.riskPercentage,
          currentAllocation: portfolioRisk.allocationPercentage
        };
      }
      
      return {
        isValid: true,
        reason: 'Risk tier constraints valid',
        riskTier: positionValidation.riskTier,
        allocationUsed: positionValidation.allocationUsed,
        riskAmount: positionValidation.riskAmount,
        portfolioRisk: updatedPortfolioRisk
      };
      
    } catch (error) {
      logger.error(`Error validating risk tier constraints for ${action.symbol}:`, error);
      return {
        isValid: false,
        reason: 'Risk tier validation error',
        error: error.message
      };
    }
  }

  /**
   * Validate basic parameters
   * @param {Object} action - Action to validate
   * @returns {Object} Validation result
   */
  validateBasicParameters(action) {
    const { symbol, side, allocation_percentage, leverage, entry, stop_loss, take_profit } = action;
    
    // Check required parameters (stop_loss and take_profit can be null for database-managed levels)
    if (!symbol || !side || !allocation_percentage || !leverage || !entry) {
      return {
        isValid: false,
        reason: 'Missing required parameters',
        details: 'symbol, side, allocation_percentage, leverage, and entry are required'
      };
    }
    
    // Check parameter types and ranges
    if (typeof allocation_percentage !== 'number' || allocation_percentage < 1 || allocation_percentage > 100) {
      return {
        isValid: false,
        reason: 'Invalid allocation percentage',
        details: 'Allocation percentage must be a number between 1 and 100'
      };
    }
    
    // Validate leverage against volatility-based ranges
    const leverageValidation = this.validateLeverageRange(symbol, leverage);
    if (!leverageValidation.isValid) {
      return leverageValidation;
    }
    
    if (!['long', 'short'].includes(side)) {
      return {
        isValid: false,
        reason: 'Invalid side',
        details: 'Side must be either "long" or "short"'
      };
    }
    
    // CONSOLE LOG THE VALIDATION
    console.log('=== VALIDATOR validateBasicParameters ===');
    console.log('Action being validated:', JSON.stringify(action, null, 2));
    console.log('Entry type received:', entry);
    console.log('Entry type check:', ['market', 'limit'].includes(entry));
    
    // Convert BUY/SELL to market for validation
    const entryType = entry === 'BUY' || entry === 'SELL' ? 'market' : entry;
    console.log('Converted entry type for validation:', entryType);
    
    if (!['market', 'limit'].includes(entryType)) {
      return {
        isValid: false,
        reason: 'Invalid entry type',
        details: `Entry must be either "market" or "limit", got: ${entry}`
      };
    }
    
    if (entry === 'limit' && (!limit_price || typeof limit_price !== 'number' || limit_price <= 0)) {
      return {
        isValid: false,
        reason: 'Invalid limit price',
        details: 'Limit price is required and must be positive for limit orders'
      };
    }
    
    // Check price relationships (allow null values for database-managed levels)
    if (stop_loss !== null && typeof stop_loss !== 'number') {
      return {
        isValid: false,
        reason: 'Invalid price parameters',
        details: 'stop_loss must be a number or null'
      };
    }
    
    if (take_profit !== null && typeof take_profit !== 'number') {
      return {
        isValid: false,
        reason: 'Invalid price parameters',
        details: 'take_profit must be a number or null'
      };
    }
    
    // Validate price precision (skip if null)
    if (stop_loss !== null && !validatePricePrecision(stop_loss, symbol)) {
      return {
        isValid: false,
        reason: 'Invalid stop loss precision',
        details: `Stop loss ${stop_loss} is not valid for ${symbol} (tick size: ${getTickSize(symbol)})`
      };
    }
    
    if (take_profit !== null && !validatePricePrecision(take_profit, symbol)) {
      return {
        isValid: false,
        reason: 'Invalid take profit precision',
        details: `Take profit ${take_profit} is not valid for ${symbol} (tick size: ${getTickSize(symbol)})`
      };
    }
    
    if (entry === 'limit' && !validatePricePrecision(limit_price, symbol)) {
      return {
        isValid: false,
        reason: 'Invalid limit price precision',
        details: `Limit price ${limit_price} is not valid for ${symbol} (tick size: ${getTickSize(symbol)})`
      };
    }
    
    return {
      isValid: true,
      reason: 'Basic parameters valid'
    };
  }

  /**
   * Validate risk limits
   * @param {Object} action - Action to validate
   * @returns {Promise<Object>} Validation result
   */
  async validateRiskLimits(action) {
    try {
      const { symbol, allocation_percentage, leverage } = action;
      
      // Get current account info
      const accountInfo = await this.asterdexClient.getAccountInfo();
      const availableBalance = accountInfo.availableBalance;
      const accountValue = accountInfo.accountValue || this.config.ACCOUNT_VALUE_USD;
      
      // Calculate allocation amount
      const allocationAmount = (availableBalance * allocation_percentage) / 100;
      
      // Check if we have enough available balance
      if (allocationAmount > availableBalance) {
        return {
          isValid: false,
          reason: 'Insufficient available balance',
          details: `Allocation amount ${allocationAmount.toFixed(2)} exceeds available balance ${availableBalance.toFixed(2)}`
        };
      }
      
      // Check if allocation would exceed total account value (safety check)
      const currentPositions = await this.getCachedPositions();
      const usedBalance = this.calculateUsedBalance(currentPositions);
      const totalUsedAfterTrade = usedBalance + allocationAmount;
      
      if (totalUsedAfterTrade > accountValue) {
        return {
          isValid: false,
          reason: 'Allocation would exceed account value',
          details: `Total used balance ${totalUsedAfterTrade.toFixed(2)} would exceed account value ${accountValue.toFixed(2)}`
        };
      }
      
      return {
        isValid: true,
        reason: 'Allocation limits satisfied',
        allocationAmount: allocationAmount,
        availableBalance: availableBalance,
        usedBalance: usedBalance,
        totalUsedAfterTrade: totalUsedAfterTrade
      };
      
    } catch (error) {
      logger.error('Error validating risk limits:', error);
      return {
        isValid: false,
        reason: 'Risk validation error',
        error: error.message
      };
    }
  }

  /**
   * Calculate used balance from current positions
   * @param {Array} positions - Current positions
   * @returns {number} Used balance amount
   */
  calculateUsedBalance(positions) {
    let usedBalance = 0;
    for (const position of positions) {
      if (position && position.size && position.entryPrice) {
        usedBalance += position.size * position.entryPrice;
      }
    }
    return usedBalance;
  }

  /**
   * Validate position exclusivity
   * @param {string} symbol - Trading symbol
   * @param {string} side - Position side
   * @returns {Promise<Object>} Validation result
   */
  async validatePositionExclusivity(symbol, side) {
    try {
      const existingPosition = await this.getCachedPosition(symbol);
      
      if (!existingPosition) {
        return {
          isValid: true,
          reason: 'No existing position',
          action: 'proceed'
        };
      }
      
      const existingSide = existingPosition.side;
      
      if (existingSide === side) {
        return {
          isValid: true,
          reason: 'Same direction position exists',
          action: 'proceed',
          existingPosition: existingPosition
        };
      }
      
      // Opposite position exists - needs to be closed first
      return {
        isValid: false,
        reason: 'Opposite position exists',
        details: `Cannot open ${side} position while ${existingSide} position exists on ${symbol}`,
        action: 'close_first',
        existingPosition: existingPosition
      };
      
    } catch (error) {
      logger.error(`Error validating position exclusivity for ${symbol}:`, error);
      return {
        isValid: false,
        reason: 'Exclusivity validation error',
        error: error.message
      };
    }
  }

  /**
   * Validate liquidation safety
   * @param {Object} action - Action to validate
   * @returns {Promise<Object>} Validation result
   */
  async validateLiquidationSafety(action) {
    try {
      const { symbol, side, entry, limit_price, stop_loss, take_profit, leverage } = action;
      
      // Convert BUY/SELL to market for price fetching (like in basic validation)
      const entryType = entry === 'BUY' || entry === 'SELL' ? 'market' : entry;
      
      // Get entry price
      const entryPrice = entryType === 'market' ? await this.getCurrentPrice(symbol) : limit_price;
      
      if (!entryPrice || entryPrice <= 0) {
        return {
          isValid: false,
          reason: 'Invalid entry price',
          details: 'Could not determine valid entry price'
        };
      }
      
      // Calculate liquidation price
      const liquidationPrice = this.asterdexClient.calculateLiquidationPrice(
        symbol, side, entryPrice, leverage
      );
      
      // Skip liquidation safety validation if stop_loss and take_profit are null (database-managed levels)
      if (stop_loss === null && take_profit === null) {
        logger.info(`Skipping liquidation safety validation for ${symbol} - levels will be managed by database`);
        return {
          isValid: true,
          reason: 'Liquidation safety validation skipped - database-managed levels',
          liquidationPrice: liquidationPrice,
          safetyMargin: null
        };
      }
      
      // Validate liquidation safety
      const safetyValidation = this.asterdexClient.validateOrderSafety({
        symbol,
        side,
        entryPrice,
        leverage,
        stopLoss: stop_loss,
        takeProfit: take_profit
      });
      
      if (!safetyValidation.isValid) {
        return {
          isValid: false,
          reason: 'Liquidation safety validation failed',
          details: this.getSafetyValidationDetails(safetyValidation),
          liquidationPrice: liquidationPrice,
          safetyMargin: safetyValidation.safetyMargin
        };
      }
      
      return {
        isValid: true,
        reason: 'Liquidation safety valid',
        liquidationPrice: liquidationPrice,
        safetyMargin: safetyValidation.safetyMargin
      };
      
    } catch (error) {
      logger.error(`Error validating liquidation safety for ${action.symbol}:`, error);
      return {
        isValid: false,
        reason: 'Liquidation safety validation error',
        error: error.message
      };
    }
  }

  /**
   * Validate direction sanity
   * @param {Object} action - Action to validate
   * @returns {Object} Validation result
   */
  validateDirectionSanity(action) {
    const { side, stop_loss, take_profit, entry, limit_price } = action;
    
    // Convert BUY/SELL to market for price validation (like in other validations)
    const entryType = entry === 'BUY' || entry === 'SELL' ? 'market' : entry;
    
    // Get entry price for validation
    const entryPrice = entryType === 'market' ? 50000 : limit_price; // Simplified for validation
    
    if (!entryPrice || entryPrice <= 0) {
      return {
        isValid: false,
        reason: 'Invalid entry price for direction validation',
        details: 'Cannot validate direction without valid entry price'
      };
    }
    
    // Skip direction validation if stop_loss and take_profit are null (database-managed levels)
    if (stop_loss === null && take_profit === null) {
      return {
        isValid: true,
        reason: 'Direction sanity validation skipped - database-managed levels'
      };
    }
    
    // Validate take profit is on profit side (if provided)
    if (take_profit !== null) {
      let takeProfitValid = false;
      if (side === 'long') {
        takeProfitValid = take_profit > entryPrice;
      } else {
        takeProfitValid = take_profit < entryPrice;
      }
      
      if (!takeProfitValid) {
        return {
          isValid: false,
          reason: 'Take profit on wrong side',
          details: `For ${side} positions, take profit must be ${side === 'long' ? 'above' : 'below'} entry price`
        };
      }
    }
    
    // Validate stop loss is on loss side (if provided)
    if (stop_loss !== null) {
      let stopLossValid = false;
      if (side === 'long') {
        stopLossValid = stop_loss < entryPrice;
      } else {
        stopLossValid = stop_loss > entryPrice;
      }
      
      if (!stopLossValid) {
        return {
          isValid: false,
          reason: 'Stop loss on wrong side',
          details: `For ${side} positions, stop loss must be ${side === 'long' ? 'below' : 'above'} entry price`
        };
      }
    }
    
    return {
      isValid: true,
      reason: 'Direction sanity valid'
    };
  }

  /**
   * Get safety validation details
   * @param {Object} safetyValidation - Safety validation result
   * @returns {string} Human-readable details
   */
  getSafetyValidationDetails(safetyValidation) {
    const details = [];
    
    if (!safetyValidation.stopLossValid) {
      details.push('Stop loss is not safely positioned relative to liquidation price');
    }
    
    if (!safetyValidation.takeProfitValid) {
      details.push('Take profit is not on the profit side');
    }
    
    if (!safetyValidation.priceOrderValid) {
      details.push('Price ordering is invalid (liquidation < entry < TP for long, liquidation > entry > TP for short)');
    }
    
    return details.join('; ');
  }

  /**
   * Calculate current account risk
   * @param {Array} positions - Current positions
   * @param {number} accountValue - Account value
   * @returns {number} Current risk amount
   */
  calculateCurrentAccountRisk(positions, accountValue) {
    let totalRisk = 0;
    
    for (const position of positions) {
      const positionRisk = Math.abs(position.size * position.entryPrice * 0.02); // 2% stop loss assumption
      totalRisk += positionRisk;
    }
    
    return totalRisk;
  }

  /**
   * Calculate trade risk
   * @param {string} symbol - Trading symbol
   * @param {number} qty - Quantity
   * @param {number} stopLoss - Stop loss price
   * @param {number} takeProfit - Take profit price
   * @returns {number} Trade risk amount
   */
  calculateTradeRisk(symbol, qty, stopLoss, takeProfit) {
    // Simplified risk calculation
    const currentPrice = this.getEstimatedPrice(symbol);
    const stopLossDistance = Math.abs(currentPrice - stopLoss);
    return qty * stopLossDistance;
  }

  /**
   * Get estimated price for symbol
   * @param {string} symbol - Trading symbol
   * @returns {number} Estimated price
   */
  getEstimatedPrice(symbol) {
    const basePrices = {
      'BTCUSDT': 50000,
      'ETHUSDT': 3000,
      'SOLUSDT': 100,
      'BNBUSDT': 300,
      'XRPUSDT': 0.5,
      'DOGEUSDT': 0.08
    };
    return basePrices[symbol] || 100;
  }

  /**
   * Get current price for symbol
   * @param {string} symbol - Trading symbol
   * @returns {Promise<number>} Current price
   */
  async getCurrentPrice(symbol) {
    try {
      const ticker = await this.asterdexClient.getTicker(symbol);
      return ticker.lastPrice;
    } catch (error) {
      logger.warn(`Failed to get current price for ${symbol}, using estimated price`);
      return this.getEstimatedPrice(symbol);
    }
  }

  /**
   * Get cached position
   * @param {string} symbol - Trading symbol
   * @returns {Promise<Object|null>} Position or null
   */
  async getCachedPosition(symbol) {
    const now = Date.now();
    
    // Update cache if needed
    if (now - this.lastCacheUpdate > this.cacheTimeout) {
      try {
        const positions = await this.asterdexClient.getPositions();
        this.positionCache.clear();
        positions.forEach(pos => {
          this.positionCache.set(pos.symbol, pos);
        });
        this.lastCacheUpdate = now;
      } catch (error) {
        logger.warn('Failed to update position cache:', error);
      }
    }
    
    return this.positionCache.get(symbol) || null;
  }

  /**
   * Get cached positions
   * @returns {Promise<Array>} Array of positions
   */
  async getCachedPositions() {
    const now = Date.now();
    
    // Update cache if needed
    if (now - this.lastCacheUpdate > this.cacheTimeout) {
      try {
        const positions = await this.asterdexClient.getPositions();
        this.positionCache.clear();
        positions.forEach(pos => {
          this.positionCache.set(pos.symbol, pos);
        });
        this.lastCacheUpdate = now;
      } catch (error) {
        logger.warn('Failed to update position cache:', error);
      }
    }
    
    return Array.from(this.positionCache.values());
  }

  /**
   * Validate close position action
   * @param {Object} action - Close position action
   * @returns {Promise<Object>} Validation result
   */
  async validateClosePosition(action) {
    try {
      const { symbol } = action;
      
      const existingPosition = await this.getCachedPosition(symbol);
      
      if (!existingPosition) {
        return {
          isValid: false,
          reason: 'No position to close',
          details: `No existing position found for ${symbol}`
        };
      }
      
      return {
        isValid: true,
        reason: 'Position exists and can be closed',
        existingPosition: existingPosition
      };
      
    } catch (error) {
      logger.error(`Error validating close position for ${action.symbol}:`, error);
      return {
        isValid: false,
        reason: 'Close position validation error',
        error: error.message
      };
    }
  }

  /**
   * Get validator status
   * @returns {Object} Status information
   */
  getStatus() {
    return {
      cacheSize: this.positionCache.size,
      lastCacheUpdate: this.lastCacheUpdate,
      cacheTimeout: this.cacheTimeout
    };
  }
}
