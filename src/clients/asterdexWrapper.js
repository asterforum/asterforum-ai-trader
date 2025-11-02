/**
 * Asterdex Client Wrapper
 * Wraps the official asterdex-client to maintain compatibility with existing trading system
 */

import { AsterdexClient as OfficialAsterdexClient } from './asterdex.js';
import { logger } from '../utils/logger.js';

export class AsterdexClient {
  constructor(config) {
    this.config = config;
    // Pass config directly - the original client expects ASTERDEX_API_KEY, ASTERDEX_API_SECRET, etc.
    this.client = new OfficialAsterdexClient(config);
  }

  /**
   * Test connection to Asterdex API
   */
  async testConnection() {
    try {
      const ticker = await this.client.getTicker('BTCUSDT');
      return ticker && ticker.lastPrice;
    } catch (error) {
      logger.error('Asterdex connection test failed:', error.message);
      return false;
    }
  }

  /**
   * Get account information
   */
  async getAccountInfo() {
    try {
      // Use the original client's getAccountInfo method
      return await this.client.getAccountInfo();
    } catch (error) {
      logger.error('Failed to get account info:', error);
      throw error;
    }
  }

  /**
   * Get positions
   */
  async getPositions() {
    try {
      const positions = await this.client.getPositions();
      
      // Filter and map positions - use correct field names from direct client
      const validPositions = positions
        .filter(p => {
          const size = parseFloat(p.positionAmt || '0');
          return size !== 0;
        })
        .map(pos => {
          const positionAmt = parseFloat(pos.positionAmt || '0');
          const side = positionAmt > 0 ? 'LONG' : 'SHORT';
          const size = Math.abs(positionAmt);
          
          return {
            symbol: pos.symbol,
            side: side,
            size: size,
            entryPrice: parseFloat(pos.entryPrice || '0'),
            markPrice: parseFloat(pos.markPrice || '0'),
            pnl: parseFloat(pos.unRealizedProfit || pos.unrealizedProfit || '0'),
            leverage: parseFloat(pos.leverage || '1'),
            stopLoss: pos.stopLoss || null,
            takeProfit: pos.takeProfit || null,
            notional: parseFloat(pos.notional || '0'),
            liquidationPrice: parseFloat(pos.liquidationPrice || '0')
          };
        });
      
      // Only log active positions, not all 210 positions
      if (validPositions.length > 0) {
        logger.info(`Found ${validPositions.length} active position(s):`, JSON.stringify(validPositions, null, 2));
      } else {
        logger.info('No active positions found');
      }
      
      return validPositions;
    } catch (error) {
      logger.error('Failed to get positions:', error);
      return [];
    }
  }

  /**
   * Get ticker price
   */
  async getTicker(symbol) {
    try {
      // Use the original client's getTicker method which returns full ticker data
      return await this.client.getTicker(symbol);
    } catch (error) {
      logger.error(`Failed to get ticker for ${symbol}:`, error);
      throw error;
    }
  }

  /**
   * Calculate liquidation price for a position
   * @param {number} entryPrice - Entry price of the position
   * @param {string} side - 'long' or 'short'
   * @param {number} leverage - Leverage used
   * @returns {number} Liquidation price
   */
  calculateLiquidationPrice(entryPrice, side, leverage) {
    try {
      // For long positions: liquidation = entryPrice * (1 - 1/leverage)
      // For short positions: liquidation = entryPrice * (1 + 1/leverage)
      // This is a simplified calculation - real liquidation depends on margin requirements
      
      if (side === 'long') {
        return entryPrice * (1 - 1 / leverage);
      } else if (side === 'short') {
        return entryPrice * (1 + 1 / leverage);
      } else {
        logger.warn(`Unknown side: ${side}, returning entry price`);
        return entryPrice;
      }
    } catch (error) {
      logger.error('Failed to calculate liquidation price:', error);
      return entryPrice; // Return entry price as fallback
    }
  }

  /**
   * Sleep utility function
   * @param {number} ms - Milliseconds to sleep
   */
  sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  /**
   * Place order using official client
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
        rationale,
        confidence
      } = orderParams;

      const leverageResult = await this.client.setLeverage(symbol, leverage);
      await this.sleep(500);

      const orderSide = side === 'long' ? 'BUY' : 'SELL';
      const result = await this.client.placeMarketOrderSmart(symbol, orderSide, qty, false);

      // Get current price for entry_price
      const ticker = await this.getTicker(symbol);
      const entryPrice = parseFloat(ticker.lastPrice);
      
      // Wait a moment for the position to be established, then get accurate position data
      await this.sleep(1000); // Wait 1 second for position to settle
      
      // Get accurate position data using checkTrade
      const positionData = await this.client.checkTrade(symbol);
      const liquidationPrice = positionData.hasPosition ? positionData.liquidationPrice : this.calculateLiquidationPrice(entryPrice, side, leverage);
      const unrealizedPnl = positionData.hasPosition ? positionData.unrealizedPnl : 0;

      return {
        id: result.orderId,
        symbol: symbol,
        side: side,
        qty: qty,
        leverage: leverage,
        entry: entry,
        entry_price: entryPrice,
        liquidation_price: liquidationPrice,
        unrealized_pnl: unrealizedPnl,
        limit_price: limit_price,
        stop_loss: stop_loss,
        take_profit: take_profit,
        status: 'filled',
        timestamp: new Date().toISOString(),
        rationale: rationale,
        confidence: confidence,
        executedQty: result.filledQty
      };
    } catch (error) {
      logger.error('Failed to place order:', error);
      throw error;
    }
  }

  /**
   * Close position using official client
   */
  async closePosition(symbol, reason) {
    try {
      // Get current position amount
      const positionAmount = await this.client.getPositionAmount(symbol);
      
      if (positionAmount === 0) {
        return {
          success: true,
          message: 'No position to close',
          orderId: null
        };
      }

      // Determine close side
      const closeSide = positionAmount > 0 ? 'SELL' : 'BUY';
      const closeQuantity = Math.abs(positionAmount);

      // Close position with exact quantity
      const result = await this.client.closePositionExact(symbol, closeQuantity, closeSide);
      
      // Get current market price for exit price
      const ticker = await this.client.getTicker(symbol);
      const exitPrice = ticker.lastPrice;

      return {
        success: true,
        orderId: result.orderId,
        symbol: symbol,
        reason: reason,
        closedQuantity: closeQuantity,
        exitPrice: exitPrice
      };
    } catch (error) {
      logger.error('Failed to close position:', error);
      return {
        success: false,
        error: error.message
      };
    }
  }

  /**
   * Get balance information
   */
  async getBalance() {
    try {
      const accountInfo = await this.client.getAccountInfo();
      return {
        asset: 'USDT',
        balance: accountInfo.availableBalance,
        availableBalance: accountInfo.availableBalance,
        crossWalletBalance: accountInfo.accountValue
      };
    } catch (error) {
      logger.error('Failed to get balance:', error);
      throw error;
    }
  }

  /**
   * Make request (for compatibility)
   */
  async makeRequest(method, path, queryParams = {}, body = {}) {
    try {
      if (method.toUpperCase() === 'GET') {
        return await this.client.publicRequest(method, path, queryParams);
      } else {
        return await this.client.signedRequest(method, path, queryParams, body);
      }
    } catch (error) {
      logger.error(`API request failed (${method} ${path}):`, error.response?.data || error.message);
      throw error;
    }
  }

  /**
   * Set leverage
   */
  async setLeverage(symbol, leverage) {
    try {
      return await this.client.setLeverage(symbol, leverage);
    } catch (error) {
      logger.error(`Failed to set leverage for ${symbol}:`, error);
      throw error;
    }
  }

  /**
   * Get exchange info
   */
  async getExchangeInfo() {
    try {
      return await this.client.getExchangeInfo();
    } catch (error) {
      logger.error('Failed to get exchange info:', error);
      throw error;
    }
  }

  /**
   * Calculate max position using official client
   */
  async calculateMaxPosition(symbol, leverage, safetyBuffer = 0.98) {
    try {
      return await this.client.calculateMaxPosition(symbol, leverage, safetyBuffer);
    } catch (error) {
      logger.error(`Failed to calculate max position for ${symbol}:`, error);
      throw error;
    }
  }

  /**
   * Calculate liquidation price
   * @param {string} symbol - Trading symbol
   * @param {string} side - Trade side (long/short)
   * @param {number} entryPrice - Entry price
   * @param {number} leverage - Leverage
   * @returns {number} Liquidation price
   */
  calculateLiquidationPrice(symbol, side, entryPrice, leverage) {
    try {
      if (side === 'long') {
        return entryPrice * (1 - 0.9 / leverage); // 90% of margin
      } else {
        return entryPrice * (1 + 0.9 / leverage); // 90% of margin
      }
    } catch (error) {
      logger.error(`Failed to calculate liquidation price for ${symbol}:`, error);
      throw error;
    }
  }

  /**
   * Validate order safety
   * @param {string} symbol - Trading symbol
   * @param {string} side - Trade side (long/short)
   * @param {number} entryPrice - Entry price
   * @param {number} stopLoss - Stop loss price
   * @param {number} leverage - Leverage
   * @returns {Object} Validation result
   */
  validateOrderSafety(symbol, side, entryPrice, stopLoss, leverage) {
    try {
      const liquidationPrice = this.calculateLiquidationPrice(symbol, side, entryPrice, leverage);
      
      // Check if stop loss is safely positioned
      let isStopLossSafe = true;
      if (stopLoss) {
        if (side === 'long') {
          isStopLossSafe = stopLoss < entryPrice && stopLoss > liquidationPrice;
        } else {
          isStopLossSafe = stopLoss > entryPrice && stopLoss < liquidationPrice;
        }
      }

      return {
        isValid: isStopLossSafe,
        liquidationPrice: liquidationPrice,
        stopLossSafe: isStopLossSafe
      };
    } catch (error) {
      logger.error(`Failed to validate order safety for ${symbol}:`, error);
      return {
        isValid: false,
        error: error.message
      };
    }
  }

  /**
   * Check trade information using the new checkTrade function
   * @param {string} symbol - Trading symbol
   * @returns {Promise<Object>} Trade information
   */
  async checkTrade(symbol) {
    try {
      return await this.client.checkTrade(symbol);
    } catch (error) {
      logger.error(`Failed to check trade for ${symbol}:`, error);
      throw error;
    }
  }

  /**
   * Place market order with smart precision
   * @param {string} symbol - Trading symbol
   * @param {string} side - Order side (BUY/SELL)
   * @param {number} quantity - Order quantity
   * @param {boolean} reduceOnly - Whether this is a reduce-only order
   * @returns {Promise<Object>} Order result
   */
  async placeMarketOrderSmart(symbol, side, quantity, reduceOnly = false) {
    try {
      return await this.client.placeMarketOrderSmart(symbol, side, quantity, reduceOnly);
    } catch (error) {
      logger.error(`Failed to place market order for ${symbol}:`, error);
      throw error;
    }
  }

  /**
   * Get available balance for an asset
   * @param {string} asset - Asset symbol (e.g., 'USDT')
   * @returns {Promise<number>} Available balance
   */
  async getAvailableBalance(asset = 'USDT') {
    try {
      return await this.client.getAvailableBalance(asset);
    } catch (error) {
      logger.error(`Failed to get available balance for ${asset}:`, error);
      throw error;
    }
  }

  /**
   * Get total balance for an asset
   * @param {string} asset - Asset symbol (e.g., 'USDT')
   * @returns {Promise<number>} Total balance
   */
  async getTotalBalance(asset = 'USDT') {
    try {
      return await this.client.getTotalBalance(asset);
    } catch (error) {
      logger.error(`Failed to get total balance for ${asset}:`, error);
      throw error;
    }
  }

  /**
   * Get cross wallet balance for an asset
   * @param {string} asset - Asset symbol (e.g., 'USDT')
   * @returns {Promise<number>} Cross wallet balance
   */
  async getCrossWalletBalance(asset = 'USDT') {
    try {
      return await this.client.getCrossWalletBalance(asset);
    } catch (error) {
      logger.error(`Failed to get cross wallet balance for ${asset}:`, error);
      throw error;
    }
  }

  /**
   * Get positions for specific symbol (raw data)
   * @param {string} symbol - Symbol to get positions for
   * @returns {Promise<Array>} Raw positions array
   */
  async getPositionsForSymbol(symbol) {
    try {
      return await this.client.getPositions(symbol);
    } catch (error) {
      logger.error(`Failed to get positions for ${symbol}:`, error);
      throw error;
    }
  }

  /**
   * Get position amount for a symbol
   * @param {string} symbol - Trading symbol
   * @returns {Promise<number>} Position amount (>0 for long, <0 for short, 0 for no position)
   */
  async getPositionAmount(symbol) {
    try {
      return await this.client.getPositionAmount(symbol);
    } catch (error) {
      logger.error(`Failed to get position amount for ${symbol}:`, error);
      throw error;
    }
  }


  /**
   * Close position with exact quantity
   * @param {string} symbol - Trading symbol
   * @param {number} exactQuantity - Exact quantity to close
   * @param {string} side - Side (BUY/SELL)
   * @returns {Promise<Object>} Close result
   */
  async closePositionExact(symbol, exactQuantity, side) {
    try {
      return await this.client.closePositionExact(symbol, exactQuantity, side);
    } catch (error) {
      logger.error(`Failed to close position exact for ${symbol}:`, error);
      throw error;
    }
  }

  /**
   * Get last price for a symbol
   * @param {string} symbol - Trading symbol
   * @returns {Promise<number>} Last price
   */
  async getLastPrice(symbol) {
    try {
      const ticker = await this.client.getTicker(symbol);
      return ticker.lastPrice;
    } catch (error) {
      logger.error(`Failed to get last price for ${symbol}:`, error);
      throw error;
    }
  }

  /**
   * Get 24hr ticker for a symbol
   * @param {string} symbol - Trading symbol
   * @returns {Promise<Object>} Ticker data
   */
  async get24hrTicker(symbol) {
    try {
      return await this.client.get24hrTicker(symbol);
    } catch (error) {
      logger.error(`Failed to get 24hr ticker for ${symbol}:`, error);
      throw error;
    }
  }

  /**
   * Get open orders
   * @param {string} symbol - Optional symbol filter
   * @returns {Promise<Array>} Open orders array
   */
  async getOpenOrders(symbol = null) {
    try {
      return await this.client.getOpenOrders(symbol);
    } catch (error) {
      logger.error(`Failed to get open orders for ${symbol || 'all'}:`, error);
      throw error;
    }
  }

  /**
   * Cancel order
   * @param {string} symbol - Trading symbol
   * @param {number} orderId - Order ID to cancel
   * @returns {Promise<Object>} Cancel result
   */
  async cancelOrder(symbol, orderId) {
    try {
      return await this.client.cancelOrder(symbol, orderId);
    } catch (error) {
      logger.error(`Failed to cancel order ${orderId} for ${symbol}:`, error);
      throw error;
    }
  }

  /**
   * Cancel all orders for a symbol
   * @param {string} symbol - Trading symbol
   * @returns {Promise<Object>} Cancel result
   */
  async cancelAllOrders(symbol) {
    try {
      return await this.client.cancelAllOrders(symbol);
    } catch (error) {
      logger.error(`Failed to cancel all orders for ${symbol}:`, error);
      throw error;
    }
  }

  /**
   * Get klines/candlestick data
   * @param {string} symbol - Trading symbol
   * @param {string} interval - Kline interval (1m, 3m, 5m, 15m, 30m, 1h, 2h, 4h, 6h, 8h, 12h, 1d, 3d, 1w, 1M)
   * @param {number} limit - Number of klines to retrieve
   * @returns {Promise<Array>} Kline data
   */
  async getKlines(symbol, interval = '3m', limit = 100) {
    try {
      // Original client expects (symbol, interval, limit) not an object
      return await this.client.getKlines(symbol, interval, limit);
    } catch (error) {
      logger.error(`Failed to get klines for ${symbol}:`, error);
      throw error;
    }
  }

}
