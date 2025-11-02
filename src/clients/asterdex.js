/**
 * Asterdex API Client
 * Primary trading interface with comprehensive order management and position tracking
 */

import axios from 'axios';
import crypto from 'crypto';
import { logger } from '../utils/logger.js';
import { adjustPricePrecision, getTickSize } from '../indicators/ta.js';

export class AsterdexClient {
  constructor(config) {
    this.apiKey = config.ASTERDEX_API_KEY;
    this.apiSecret = config.ASTERDEX_API_SECRET;
    this.baseURL = config.ASTERDEX_BASE_URL || 'https://fapi.asterdex.com';
    this.recvWindow = 50000; // 50 seconds
    
    // Create axios instance
    this.client = axios.create({
      baseURL: this.baseURL,
      timeout: 30000,
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'X-MBX-APIKEY': this.apiKey
      }
    });
    
    logger.info(`Asterdex client initialized: ${this.baseURL}`);
  }

  /**
   * Generate signature for authenticated requests
   * @param {Object} params - Request parameters
   * @param {string} method - HTTP method
   * @param {string} endpoint - API endpoint
   * @returns {Object} Signed parameters
   */
  generateSignature(params, method = 'GET', endpoint = '') {
    const timestamp = Date.now();
    
    // Add common parameters
    const signedParams = {
      ...params,
      timestamp: timestamp,
      recvWindow: this.recvWindow
    };
    
    // Create query string (sorted by key)
    const queryString = Object.keys(signedParams)
      .sort()
      .map(key => `${key}=${signedParams[key]}`)
      .join('&');
    
    // Generate signature using HMAC SHA256 with API secret
    const signature = crypto
      .createHmac('sha256', this.apiSecret)
      .update(queryString)
      .digest('hex');
    
    return {
      ...signedParams,
      signature: signature
    };
  }

  /**
   * Make authenticated request to Asterdex API
   * @param {string} method - HTTP method
   * @param {string} endpoint - API endpoint
   * @param {Object} params - Request parameters
   * @param {Object} body - Request body (for POST requests)
   * @returns {Promise<Object>} API response
   */
  async makeRequest(method, endpoint, params = {}, body = {}) {
    try {
      const timestamp = Date.now();
      
      if (method.toUpperCase() === 'GET') {
        // For GET requests: add timestamp and recvWindow to query params
        const queryParams = {
          ...params,
          timestamp: timestamp,
          recvWindow: this.recvWindow
        };
        
        // Create query string (sorted by key)
        const queryString = Object.keys(queryParams)
          .sort()
          .map(key => `${key}=${queryParams[key]}`)
          .join('&');
        
        // Generate signature
        const signature = crypto
          .createHmac('sha256', this.apiSecret)
          .update(queryString)
          .digest('hex');
        
        // Add signature to query string
        const finalQueryString = `${queryString}&signature=${signature}`;
        const url = `${this.baseURL}${endpoint}?${finalQueryString}`;
        
        const response = await this.client.get(url);
        return response.data;
        
      } else {
        // For POST requests: add timestamp and recvWindow to body
        const formData = {
          ...body,
          timestamp: timestamp,
          recvWindow: this.recvWindow
        };
        
        // Create form string (sorted by key)
        const formString = Object.keys(formData)
          .sort()
          .map(key => `${key}=${formData[key]}`)
          .join('&');
        
        // Generate signature
        const signature = crypto
          .createHmac('sha256', this.apiSecret)
          .update(formString)
          .digest('hex');
        
        // Add signature to form data
        const finalFormData = `${formString}&signature=${signature}`;
        
        const response = await this.client.post(endpoint, finalFormData, {
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded'
          }
        });
        
        return response.data;
      }
    } catch (error) {
      logger.error(`Asterdex API error (${method} ${endpoint}):`, error.response?.data || error.message);
      throw error;
    }
  }

  /**
   * Get account information
   * @returns {Promise<Object>} Account information
   */
  async getAccountInfo() {
    try {
      const response = await this.makeRequest('GET', '/fapi/v2/account');
      
      // Log USDT balance
      const usdtAsset = response.assets?.find(asset => asset.asset === 'USDT');
      if (usdtAsset) {
        console.log(`💰 USDT Balance: ${parseFloat(usdtAsset.availableBalance).toFixed(2)} USDT (Available: ${parseFloat(usdtAsset.availableBalance).toFixed(2)}, Wallet: ${parseFloat(usdtAsset.walletBalance).toFixed(2)})`);
      } else {
        console.log(`💰 USDT Balance: Not found in assets`);
      }
      
      console.log(`📊 Account Summary:`);
      console.log(`   Total Wallet Balance: ${parseFloat(response.totalWalletBalance || 0).toFixed(2)} USDT`);
      console.log(`   Available Balance: ${parseFloat(response.availableBalance || 0).toFixed(2)} USDT`);
      console.log(`   Total Unrealized PnL: ${parseFloat(response.totalUnrealizedProfit || 0).toFixed(2)} USDT`);
      console.log(`   Total Margin Balance: ${parseFloat(response.totalMarginBalance || 0).toFixed(2)} USDT`);
      
      return {
        accountValue: parseFloat(response.totalWalletBalance) || 0,
        availableBalance: parseFloat(response.availableBalance) || 0,
        totalPnL: parseFloat(response.totalUnrealizedProfit) || 0,
        totalMarginBalance: parseFloat(response.totalMarginBalance) || 0,
        positions: response.positions || [],
        assets: response.assets || []
      };
    } catch (error) {
      logger.error('Failed to get account info:', error);
      throw error;
    }
  }

  /**
   * Get positions
   * @param {string} symbol - Optional symbol filter
   * @returns {Promise<Array>} Array of positions
   */
  async getPositions(symbol = null) {
    try {
      const params = symbol ? { symbol } : {};
      const response = await this.makeRequest('GET', '/fapi/v2/positionRisk', params);
      
      return response
        .filter(pos => parseFloat(pos.positionAmt) !== 0)
        .map(pos => ({
          symbol: pos.symbol,
          side: parseFloat(pos.positionAmt) > 0 ? 'long' : 'short',
          size: Math.abs(parseFloat(pos.positionAmt)),
          entryPrice: parseFloat(pos.entryPrice),
          markPrice: parseFloat(pos.markPrice),
          pnl: parseFloat(pos.unrealizedPnl),
          leverage: parseFloat(pos.leverage),
          notional: parseFloat(pos.notional),
          liquidationPrice: parseFloat(pos.liquidationPrice),
          marginType: pos.marginType,
          isolatedMargin: parseFloat(pos.isolatedMargin)
        }));
    } catch (error) {
      logger.error('Failed to get positions:', error);
      throw error;
    }
  }

  /**
   * Get position by symbol
   * @param {string} symbol - Trading symbol
   * @returns {Promise<Object|null>} Position or null
   */
  async getPositionBySymbol(symbol) {
    try {
      const positions = await this.getPositions(symbol);
      return positions.find(pos => pos.symbol === symbol) || null;
    } catch (error) {
      logger.error(`Failed to get position for ${symbol}:`, error);
      return null;
    }
  }

  /**
   * Place order
   * @param {Object} orderParams - Order parameters
   * @returns {Promise<Object>} Order response
   */
  async placeOrder(orderParams) {
    try {
      const {
        symbol,
        side,
        qty,
        leverage,
        entry,
        limit_price,
        stop_loss,
        take_profit,
        invalidation,
        rationale,
        confidence
      } = orderParams;

      // Convert side to Asterdex format
      const orderSide = side === 'long' ? 'BUY' : 'SELL';
      
      // Basic order parameters - match working example format
      const params = {
        symbol: symbol,
        side: orderSide,
        type: entry === 'market' ? 'MARKET' : 'LIMIT',
        positionSide: 'BOTH', // Single position mode
        quantity: qty.toString(),
        newOrderRespType: 'RESULT' // Get full order result like working example
      };

      // Add limit price if not market order
      if (entry === 'limit' && limit_price) {
        params.price = limit_price.toString();
        params.timeInForce = 'GTC';
      }

      logger.info(`Placing ${side} order for ${symbol}: ${qty} @ ${entry}`);
      
      const response = await this.makeRequest('POST', '/fapi/v1/order', {}, params);
      
      // If order was successful, attach OCO orders for stop loss and take profit
      if (response.orderId && (stop_loss || take_profit)) {
        await this.attachOCOOrders(symbol, response.orderId, stop_loss, take_profit);
      }
      
      return {
        id: response.orderId,
        symbol: symbol,
        side: side,
        qty: qty,
        leverage: leverage,
        entry: entry,
        limit_price: limit_price,
        stop_loss: stop_loss,
        take_profit: take_profit,
        status: 'pending',
        timestamp: new Date().toISOString(),
        rationale: rationale,
        confidence: confidence
      };
    } catch (error) {
      logger.error('Failed to place order:', error);
      throw error;
    }
  }

  /**
   * Attach OCO orders for stop loss and take profit
   * @param {string} symbol - Trading symbol
   * @param {string} orderId - Main order ID
   * @param {number} stopLoss - Stop loss price
   * @param {number} takeProfit - Take profit price
   */
  async attachOCOOrders(symbol, orderId, stopLoss, takeProfit) {
    try {
      if (stopLoss) {
        await this.placeStopLossOrder(symbol, stopLoss);
      }
      if (takeProfit) {
        await this.placeTakeProfitOrder(symbol, takeProfit);
      }
    } catch (error) {
      logger.error('Failed to attach OCO orders:', error);
      // Don't throw - main order was successful
    }
  }

  /**
   * Place stop loss order
   * @param {string} symbol - Trading symbol
   * @param {number} stopPrice - Stop price
   */
  async placeStopLossOrder(symbol, stopPrice) {
    try {
      const params = {
        symbol: symbol,
        side: 'SELL', // Will be adjusted based on position
        type: 'STOP_MARKET',
        stopPrice: stopPrice.toString(),
        timeInForce: 'GTC'
      };
      
      await this.makeRequest('POST', '/fapi/v1/order', params);
      logger.info(`Stop loss order placed for ${symbol} at ${stopPrice}`);
    } catch (error) {
      logger.error(`Failed to place stop loss for ${symbol}:`, error);
    }
  }

  /**
   * Place take profit order
   * @param {string} symbol - Trading symbol
   * @param {number} takeProfitPrice - Take profit price
   */
  async placeTakeProfitOrder(symbol, takeProfitPrice) {
    try {
      const params = {
        symbol: symbol,
        side: 'SELL', // Will be adjusted based on position
        type: 'LIMIT',
        price: takeProfitPrice.toString(),
        timeInForce: 'GTC'
      };
      
      await this.makeRequest('POST', '/fapi/v1/order', params);
      logger.info(`Take profit order placed for ${symbol} at ${takeProfitPrice}`);
    } catch (error) {
      logger.error(`Failed to place take profit for ${symbol}:`, error);
    }
  }

  /**
   * Close position
   * @param {string} symbol - Trading symbol
   * @param {string} reason - Reason for closing
   * @returns {Promise<Object>} Close order response
   */
  async closePosition(symbol, reason) {
    try {
      const position = await this.getPositionBySymbol(symbol);
      if (!position) {
        logger.warn(`No position found for ${symbol}`);
        return null;
      }

      const closeSide = position.side === 'long' ? 'SELL' : 'BUY';
      
      const params = {
        symbol: symbol,
        side: closeSide,
        type: 'MARKET',
        quantity: position.size.toString(),
        positionSide: 'BOTH',
        reduceOnly: true
      };

      logger.info(`Closing position for ${symbol}: ${reason}`);
      
      const response = await this.makeRequest('POST', '/fapi/v1/order', params);
      
      return {
        id: response.orderId,
        symbol: symbol,
        side: position.side,
        qty: position.size,
        reason: reason,
        status: 'pending',
        timestamp: new Date().toISOString()
      };
    } catch (error) {
      logger.error(`Failed to close position for ${symbol}:`, error);
      throw error;
    }
  }

  /**
   * Modify orders (attach/adjust stop-loss and take-profit)
   * @param {string} symbol - Trading symbol
   * @param {number} stopLoss - New stop loss price
   * @param {number} takeProfit - New take profit price
   * @param {string} reason - Reason for modification
   * @returns {Promise<Array>} Modified orders
   */
  async modifyOrders(symbol, stopLoss, takeProfit, reason) {
    try {
      logger.info(`Modifying orders for ${symbol}: SL=${stopLoss}, TP=${takeProfit}`);
      
      // Cancel existing orders first
      await this.cancelAllOpenOrders(symbol);
      
      // Place new OCO orders
      if (stopLoss || takeProfit) {
        await this.attachOCOOrders(symbol, null, stopLoss, takeProfit);
      }
      
      return [];
    } catch (error) {
      logger.error(`Failed to modify orders for ${symbol}:`, error);
      throw error;
    }
  }

  /**
   * Cancel all open orders for a symbol
   * @param {string} symbol - Trading symbol
   * @returns {Promise<Object>} Cancel response
   */
  async cancelAllOpenOrders(symbol) {
    try {
      const params = { symbol: symbol };
      const response = await this.makeRequest('DELETE', '/fapi/v1/allOpenOrders', params);
      logger.info(`Cancelled all open orders for ${symbol}`);
      return response;
    } catch (error) {
      logger.error(`Failed to cancel orders for ${symbol}:`, error);
      throw error;
    }
  }

  /**
   * Get market data (price, klines, etc.)
   * @param {string} symbol - Trading symbol
   * @param {string} interval - Kline interval (1m, 3m, 5m, 15m, 30m, 1h, 2h, 4h, 6h, 8h, 12h, 1d, 3d, 1w, 1M)
   * @param {number} limit - Number of klines to retrieve
   * @returns {Promise<Array>} Kline data
   */
  async getKlines(symbol, interval = '3m', limit = 100) {
    try {
      const params = {
        symbol: symbol,
        interval: interval,
        limit: limit
      };
      
      const response = await this.makeRequest('GET', '/fapi/v1/klines', params);
      
      return response.map(kline => ({
        openTime: kline[0],
        open: parseFloat(kline[1]),
        high: parseFloat(kline[2]),
        low: parseFloat(kline[3]),
        close: parseFloat(kline[4]),
        volume: parseFloat(kline[5]),
        closeTime: kline[6],
        quoteVolume: parseFloat(kline[7]),
        trades: kline[8],
        takerBuyBaseVolume: parseFloat(kline[9]),
        takerBuyQuoteVolume: parseFloat(kline[10])
      }));
    } catch (error) {
      logger.error(`Failed to get klines for ${symbol}:`, error);
      throw error;
    }
  }

  /**
   * Get 24hr ticker price change statistics
   * @param {string} symbol - Trading symbol
   * @returns {Promise<Object>} Ticker data
   */
  async getTicker(symbol) {
    try {
      const params = { symbol: symbol };
      const response = await this.makeRequest('GET', '/fapi/v1/ticker/24hr', params);
      
      return {
        symbol: response.symbol,
        priceChange: parseFloat(response.priceChange),
        priceChangePercent: parseFloat(response.priceChangePercent),
        weightedAvgPrice: parseFloat(response.weightedAvgPrice),
        prevClosePrice: parseFloat(response.prevClosePrice),
        lastPrice: parseFloat(response.lastPrice),
        lastQty: parseFloat(response.lastQty),
        bidPrice: parseFloat(response.bidPrice),
        askPrice: parseFloat(response.askPrice),
        openPrice: parseFloat(response.openPrice),
        highPrice: parseFloat(response.highPrice),
        lowPrice: parseFloat(response.lowPrice),
        volume: parseFloat(response.volume),
        quoteVolume: parseFloat(response.quoteVolume),
        openTime: response.openTime,
        closeTime: response.closeTime,
        count: response.count
      };
    } catch (error) {
      logger.error(`Failed to get ticker for ${symbol}:`, error);
      throw error;
    }
  }

  /**
   * Get funding rate history
   * @param {string} symbol - Trading symbol
   * @param {number} limit - Number of records
   * @returns {Promise<Array>} Funding rate data
   */
  async getFundingRate(symbol, limit = 1) {
    try {
      const params = {
        symbol: symbol,
        limit: limit
      };
      
      const response = await this.makeRequest('GET', '/fapi/v1/fundingRate', params);
      
      return response.map(rate => ({
        symbol: rate.symbol,
        fundingTime: rate.fundingTime,
        fundingRate: parseFloat(rate.fundingRate)
      }));
    } catch (error) {
      logger.error(`Failed to get funding rate for ${symbol}:`, error);
      throw error;
    }
  }

  /**
   * Get open interest
   * @param {string} symbol - Trading symbol
   * @returns {Promise<Object>} Open interest data
   */
  async getOpenInterest(symbol) {
    try {
      const params = { symbol: symbol };
      const response = await this.makeRequest('GET', '/fapi/v1/openInterest', params);
      
      return {
        symbol: response.symbol,
        openInterest: parseFloat(response.openInterest),
        time: response.time
      };
    } catch (error) {
      logger.error(`Failed to get open interest for ${symbol}:`, error);
      throw error;
    }
  }

  /**
   * Set leverage for a symbol
   * @param {string} symbol - Trading symbol
   * @param {number} leverage - Leverage value
   * @returns {Promise<Object>} Leverage response
   */
  async setLeverage(symbol, leverage) {
    try {
      const params = {
        symbol: symbol,
        leverage: leverage
      };
      
      const response = await this.makeRequest('POST', '/fapi/v1/leverage', params);
      logger.info(`Leverage set to ${leverage}x for ${symbol}`);
      return response;
    } catch (error) {
      logger.error(`Failed to set leverage for ${symbol}:`, error);
      throw error;
    }
  }

  /**
   * Calculate liquidation price for a position
   * @param {string} symbol - Trading symbol
   * @param {string} side - Position side ('long' or 'short')
   * @param {number} entryPrice - Entry price
   * @param {number} leverage - Leverage multiplier
   * @param {number} margin - Margin amount (optional)
   * @returns {number} Liquidation price
   */
  calculateLiquidationPrice(symbol, side, entryPrice, leverage, margin = null) {
    try {
      // Simplified liquidation price calculation
      // In a real implementation, this would use the exchange's specific formula
      // and account for maintenance margin requirements
      
      const maintenanceMarginRate = 0.004; // 0.4% maintenance margin (typical for crypto futures)
      const notionalValue = entryPrice * leverage;
      
      if (side === 'long') {
        // For long positions: liquidation price = entry - (margin / leverage)
        // Simplified: liq = entry * (1 - (1/leverage) + maintenance_margin)
        const liquidationPrice = entryPrice * (1 - (1 / leverage) + maintenanceMarginRate);
        return Math.max(liquidationPrice, entryPrice * 0.1); // Minimum 10% of entry price
      } else {
        // For short positions: liquidation price = entry + (margin / leverage)
        // Simplified: liq = entry * (1 + (1/leverage) - maintenance_margin)
        const liquidationPrice = entryPrice * (1 + (1 / leverage) - maintenanceMarginRate);
        return Math.min(liquidationPrice, entryPrice * 2); // Maximum 200% of entry price
      }
    } catch (error) {
      logger.error(`Error calculating liquidation price for ${symbol}:`, error);
      // Return conservative liquidation price
      return side === 'long' ? entryPrice * 0.5 : entryPrice * 1.5;
    }
  }

  /**
   * Validate order parameters for liquidation safety
   * @param {Object} orderParams - Order parameters
   * @returns {Object} Validation result
   */
  validateOrderSafety(orderParams) {
    const { symbol, side, entryPrice, leverage, stopLoss, takeProfit } = orderParams;
    
    try {
      const liquidationPrice = this.calculateLiquidationPrice(symbol, side, entryPrice, leverage);
      
      // Validate stop loss relative to liquidation price
      let stopLossValid = false;
      if (side === 'long') {
        stopLossValid = stopLoss > liquidationPrice;
      } else {
        stopLossValid = stopLoss < liquidationPrice;
      }
      
      // Validate take profit is on profit side
      let takeProfitValid = false;
      if (side === 'long') {
        takeProfitValid = takeProfit > entryPrice;
      } else {
        takeProfitValid = takeProfit < entryPrice;
      }
      
      // Validate price ordering
      let priceOrderValid = false;
      if (side === 'long') {
        priceOrderValid = liquidationPrice < entryPrice && entryPrice < takeProfit;
      } else {
        priceOrderValid = liquidationPrice > entryPrice && entryPrice > takeProfit;
      }
      
      const isValid = stopLossValid && takeProfitValid && priceOrderValid;
      
      return {
        isValid: isValid,
        liquidationPrice: liquidationPrice,
        stopLossValid: stopLossValid,
        takeProfitValid: takeProfitValid,
        priceOrderValid: priceOrderValid,
        safetyMargin: side === 'long' 
          ? ((stopLoss - liquidationPrice) / liquidationPrice) * 100
          : ((liquidationPrice - stopLoss) / liquidationPrice) * 100
      };
    } catch (error) {
      logger.error(`Error validating order safety for ${symbol}:`, error);
      return {
        isValid: false,
        error: error.message,
        liquidationPrice: null
      };
    }
  }

  /**
   * Adjust order parameters for safety
   * @param {Object} orderParams - Original order parameters
   * @returns {Object} Adjusted order parameters
   */
  adjustOrderForSafety(orderParams) {
    const { symbol, side, entryPrice, leverage, stopLoss, takeProfit, qty } = orderParams;
    
    try {
      let adjustedParams = { ...orderParams };
      let maxAttempts = 5;
      let attempt = 0;
      
      while (attempt < maxAttempts) {
        const validation = this.validateOrderSafety(adjustedParams);
        
        if (validation.isValid) {
          logger.info(`Order safety validation passed for ${symbol} on attempt ${attempt + 1}`);
          return adjustedParams;
        }
        
        // Adjust parameters based on validation failures
        if (!validation.stopLossValid) {
          // Adjust stop loss to be safer
          const liquidationPrice = validation.liquidationPrice;
          let newStopLoss;
          if (side === 'long') {
            newStopLoss = liquidationPrice * 1.05; // 5% above liquidation
          } else {
            newStopLoss = liquidationPrice * 0.95; // 5% below liquidation
          }
          adjustedParams.stopLoss = adjustPricePrecision(newStopLoss, symbol);
        }
        
        if (!validation.takeProfitValid) {
          // Adjust take profit to be on profit side
          let newTakeProfit;
          if (side === 'long') {
            newTakeProfit = entryPrice * 1.02; // 2% above entry
          } else {
            newTakeProfit = entryPrice * 0.98; // 2% below entry
          }
          adjustedParams.takeProfit = adjustPricePrecision(newTakeProfit, symbol);
        }
        
        if (!validation.priceOrderValid) {
          // Reduce leverage to improve safety
          adjustedParams.leverage = Math.max(1, Math.floor(adjustedParams.leverage * 0.8));
          
          // If leverage is already 1, reduce quantity
          if (adjustedParams.leverage === 1) {
            adjustedParams.qty = adjustedParams.qty * 0.8;
          }
        }
        
        attempt++;
      }
      
      logger.warn(`Could not adjust order for safety after ${maxAttempts} attempts for ${symbol}`);
      return null; // Return null to indicate adjustment failed
      
    } catch (error) {
      logger.error(`Error adjusting order for safety for ${symbol}:`, error);
      return null;
    }
  }

  /**
   * Test connectivity
   * @returns {Promise<boolean>} True if connected
   */
  async testConnection() {
    try {
      await this.makeRequest('GET', '/fapi/v1/ping');
      logger.info('Asterdex connection test successful');
      return true;
    } catch (error) {
      logger.error('Asterdex connection test failed:', error);
      return false;
    }
  }
}
