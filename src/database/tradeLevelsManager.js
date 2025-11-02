/**
 * Trade Levels Manager
 * Manages stop loss and take profit levels in the database
 * Handles level monitoring and trade cleanup
 */

import { logger } from '../utils/logger.js';

export class TradeLevelsManager {
  constructor(databaseClient) {
    this.db = databaseClient;
    this.activeLevels = new Map(); // Cache for active levels
    this.lastUpdate = 0;
    this.updateInterval = 30000; // 30 seconds
  }

  /**
   * Convert symbol from exchange format to database format
   * @param {string} symbol - Exchange symbol (e.g., BTCUSDT)
   * @returns {string} Database symbol (e.g., BTC)
   */
  convertSymbolForDatabase(symbol) {
    // Remove USDT suffix for database storage
    return symbol.replace('USDT', '');
  }

  /**
   * Convert symbol from database format to exchange format
   * @param {string} symbol - Database symbol (e.g., BTC)
   * @returns {string} Exchange symbol (e.g., BTCUSDT)
   */
  convertSymbolForExchange(symbol) {
    // Add USDT suffix for exchange operations
    return symbol + 'USDT';
  }

  /**
   * Save trade levels to database
   * @param {Object} tradeData - Trade data with levels
   * @returns {Promise<Object>} Saved trade record
   */
  async saveTradeLevels(tradeData) {
    try {
      const {
        orderId,
        symbol,
        side,
        entryPrice,
        stopLoss,
        takeProfit,
        leverage,
        qty,
        rationale,
        meta = {}
      } = tradeData;

      logger.info(`💾 Saving trade levels for ${symbol} ${side}:`);
      logger.info(`   Stop Loss: ${stopLoss} USDT`);
      logger.info(`   Take Profit: ${takeProfit} USDT`);
      logger.info(`   Entry Price: ${entryPrice} USDT`);

      // Convert symbol for database storage
      const dbSymbol = this.convertSymbolForDatabase(symbol);

      // Save to database
      const tradeRecord = await this.db.logTrade({
        symbol: dbSymbol,
        side,
        leverage,
        qty,
        entryPrice,
        stopLoss,
        takeProfit,
        liquidationPrice: this.calculateLiquidationPrice(entryPrice, side, leverage),
        rationale,
        meta: {
          ...meta,
          orderId,
          levelsManaged: true,
          savedAt: new Date().toISOString(),
          originalSymbol: symbol // Keep original symbol for reference
        }
      });

      // Cache for monitoring
      this.activeLevels.set(orderId, {
        id: tradeRecord.id,
        orderId,
        symbol, // Keep original symbol for exchange operations
        dbSymbol, // Database symbol
        side,
        entryPrice,
        stopLoss,
        takeProfit,
        status: 'opened',
        createdAt: tradeRecord.created_at
      });

      logger.info(`✅ Trade levels saved to database: ${tradeRecord.id}`);
      return tradeRecord;

    } catch (error) {
      logger.error('Failed to save trade levels:', error);
      throw error;
    }
  }

  /**
   * Get active trade levels for monitoring
   * @returns {Promise<Array>} Active trade levels
   */
  async getActiveLevels() {
    try {
      // Check if cache is fresh
      const now = Date.now();
      if (now - this.lastUpdate < this.updateInterval && this.activeLevels.size > 0) {
        return Array.from(this.activeLevels.values());
      }

      // Query database for active trades
      const query = `
        SELECT id, symbol, side, entry_price, stop_loss, take_profit, 
               leverage, qty, created_at, meta
        FROM trades_log 
        WHERE status = 'opened' 
        AND (stop_loss IS NOT NULL OR take_profit IS NOT NULL)
        ORDER BY created_at DESC
      `;

      const result = await this.db.pool.query(query);
      
      // Update cache
      this.activeLevels.clear();
      result.rows.forEach(row => {
        const orderId = row.meta?.orderId || row.id;
        const originalSymbol = row.meta?.originalSymbol || this.convertSymbolForExchange(row.symbol);
        this.activeLevels.set(orderId, {
          id: row.id,
          orderId,
          symbol: originalSymbol, // Use original symbol for exchange operations
          dbSymbol: row.symbol, // Database symbol
          side: row.side,
          entryPrice: parseFloat(row.entry_price),
          stopLoss: row.stop_loss ? parseFloat(row.stop_loss) : null,
          takeProfit: row.take_profit ? parseFloat(row.take_profit) : null,
          leverage: row.leverage,
          qty: parseFloat(row.qty),
          status: 'opened',
          createdAt: row.created_at
        });
      });

      this.lastUpdate = now;
      logger.info(`📊 Found ${this.activeLevels.size} active trade levels to monitor`);
      return Array.from(this.activeLevels.values());

    } catch (error) {
      logger.error('Failed to get active levels:', error);
      return [];
    }
  }

  /**
   * Check if price levels are hit
   * @param {string} symbol - Trading symbol
   * @param {number} currentPrice - Current market price
   * @returns {Promise<Array>} Trades that hit their levels
   */
  async checkLevelsHit(symbol, currentPrice) {
    try {
      const activeLevels = await this.getActiveLevels();
      const symbolLevels = activeLevels.filter(level => level.symbol === symbol);
      const hitLevels = [];

      for (const level of symbolLevels) {
        let levelHit = false;
        let hitType = null;

        // Check stop loss
        if (level.stopLoss) {
          if (level.side === 'long' && currentPrice <= level.stopLoss) {
            levelHit = true;
            hitType = 'stop_loss';
          } else if (level.side === 'short' && currentPrice >= level.stopLoss) {
            levelHit = true;
            hitType = 'stop_loss';
          }
        }

        // Check take profit
        if (level.takeProfit && !levelHit) {
          if (level.side === 'long' && currentPrice >= level.takeProfit) {
            levelHit = true;
            hitType = 'take_profit';
          } else if (level.side === 'short' && currentPrice <= level.takeProfit) {
            levelHit = true;
            hitType = 'take_profit';
          }
        }

        if (levelHit) {
          hitLevels.push({
            ...level,
            hitType,
            hitPrice: currentPrice,
            hitAt: new Date().toISOString()
          });
        }
      }

      if (hitLevels.length > 0) {
        logger.warn(`🚨 ${hitLevels.length} trade level(s) hit for ${symbol} at ${currentPrice}`);
        hitLevels.forEach(level => {
          logger.warn(`   ${level.symbol} ${level.side}: ${level.hitType} hit at ${level.hitPrice}`);
        });
      }

      return hitLevels;

    } catch (error) {
      logger.error('Failed to check levels:', error);
      return [];
    }
  }

  /**
   * Close trade and remove from active levels
   * @param {string} tradeId - Trade ID to close
   * @param {string} reason - Reason for closing
   * @param {number} exitPrice - Exit price
   * @param {number} pnl - Profit/Loss
   * @returns {Promise<Object>} Update result
   */
  async closeTrade(tradeId, reason, exitPrice = null, pnl = null) {
    try {
      logger.info(`🔄 Closing trade ${tradeId}: ${reason}`);

      // Update database
      const updateQuery = `
        UPDATE trades_log 
        SET status = 'closed', 
            exit_price = $1, 
            pnl = $2, 
            closed_at = now(),
            updated_at = now()
        WHERE id = $3
        RETURNING id, symbol, side
      `;

      const result = await this.db.pool.query(updateQuery, [exitPrice, pnl, tradeId]);
      
      if (result.rows.length === 0) {
        throw new Error(`Trade ${tradeId} not found`);
      }

      const trade = result.rows[0];
      
      // Remove from active levels cache
      for (const [orderId, level] of this.activeLevels.entries()) {
        if (level.id === tradeId) {
          this.activeLevels.delete(orderId);
          break;
        }
      }

      logger.info(`✅ Trade closed: ${trade.symbol} ${trade.side} (${tradeId})`);
      
      // Save balance snapshot after closing trade
      try {
        const currentBalance = await this.db.getCurrentBalance();
        const totalPnl = currentBalance - 5000; // Starting balance is $5000
        await this.db.saveBalanceSnapshot(currentBalance, totalPnl);
        logger.info(`💰 Balance snapshot saved after trade close: $${currentBalance.toFixed(2)} (PnL: $${totalPnl.toFixed(2)})`);
      } catch (balanceError) {
        logger.error('Failed to save balance snapshot:', balanceError);
        // Don't fail the trade close operation
      }
      
      return {
        success: true,
        tradeId,
        symbol: trade.symbol,
        side: trade.side,
        reason,
        exitPrice,
        pnl
      };

    } catch (error) {
      logger.error(`Failed to close trade ${tradeId}:`, error);
      return {
        success: false,
        error: error.message
      };
    }
  }

  /**
   * Remove trade completely from database
   * @param {string} tradeId - Trade ID to remove
   * @returns {Promise<Object>} Removal result
   */
  async removeTrade(tradeId) {
    try {
      logger.info(`🗑️ Removing trade ${tradeId} from database`);

      // Delete from database
      const deleteQuery = `DELETE FROM trades_log WHERE id = $1 RETURNING id, symbol, side`;
      const result = await this.db.pool.query(deleteQuery, [tradeId]);
      
      if (result.rows.length === 0) {
        throw new Error(`Trade ${tradeId} not found`);
      }

      const trade = result.rows[0];
      
      // Remove from active levels cache
      for (const [orderId, level] of this.activeLevels.entries()) {
        if (level.id === tradeId) {
          this.activeLevels.delete(orderId);
          break;
        }
      }

      logger.info(`✅ Trade removed: ${trade.symbol} ${trade.side} (${tradeId})`);
      return {
        success: true,
        tradeId,
        symbol: trade.symbol,
        side: trade.side
      };

    } catch (error) {
      logger.error(`Failed to remove trade ${tradeId}:`, error);
      return {
        success: false,
        error: error.message
      };
    }
  }

  /**
   * Calculate liquidation price
   * @param {number} entryPrice - Entry price
   * @param {string} side - Trade side (long/short)
   * @param {number} leverage - Leverage
   * @returns {number} Liquidation price
   */
  calculateLiquidationPrice(entryPrice, side, leverage) {
    if (side === 'long') {
      return entryPrice * (1 - 0.9 / leverage); // 90% of margin
    } else {
      return entryPrice * (1 + 0.9 / leverage); // 90% of margin
    }
  }

  /**
   * Get trade statistics
   * @returns {Promise<Object>} Trade statistics
   */
  async getTradeStats() {
    try {
      const query = `
        SELECT 
          COUNT(*) as total_trades,
          COUNT(CASE WHEN status = 'opened' THEN 1 END) as open_trades,
          COUNT(CASE WHEN status = 'closed' THEN 1 END) as closed_trades,
          COUNT(CASE WHEN pnl > 0 THEN 1 END) as profitable_trades,
          COUNT(CASE WHEN pnl < 0 THEN 1 END) as losing_trades,
          AVG(pnl) as avg_pnl,
          SUM(pnl) as total_pnl
        FROM trades_log
      `;

      const result = await this.db.pool.query(query);
      const stats = result.rows[0];

      return {
        totalTrades: parseInt(stats.total_trades),
        openTrades: parseInt(stats.open_trades),
        closedTrades: parseInt(stats.closed_trades),
        profitableTrades: parseInt(stats.profitable_trades),
        losingTrades: parseInt(stats.losing_trades),
        avgPnl: parseFloat(stats.avg_pnl || 0),
        totalPnl: parseFloat(stats.total_pnl || 0)
      };

    } catch (error) {
      logger.error('Failed to get trade stats:', error);
      return null;
    }
  }
}
