/**
 * AsterDEX Broker Implementation
 * Uses the official asterdex-client for real trading
 */

import { AsterdexClient } from '../clients/asterdexWrapper.js';
import { TradeLevelsManager } from '../database/tradeLevelsManager.js';
import { logger } from '../utils/logger.js';

/**
 * Sleep utility for position settlement delays
 */
const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

/**
 * Position exclusivity enforcement
 * Ensures only one direction per symbol at any time
 */
async function ensureOneSideOnly(symbol, desiredSide, broker) {
  try {
    const position = await broker.getPositionBySymbol(symbol);
    
    if (!position) {
      logger.info(`No existing position for ${symbol}, proceeding with ${desiredSide}`);
      return;
    }

    const currentSide = position.side; // "long" or "short"
    
    if (currentSide === desiredSide) {
      logger.info(`Same direction position exists for ${symbol} (${currentSide}), proceeding`);
      return; // Same direction: fine (may be a size increase if you allow it)
    }

    // Opposite direction: close first, then proceed
    logger.warn(`Opposite position detected for ${symbol}: ${currentSide} -> ${desiredSide}. Closing first.`);
    await broker.closePosition(symbol, `Flip to ${desiredSide}`);
    
    // Small delay for position settlement before new order
    await sleep(200);
    
    logger.info(`Position closed for ${symbol}, ready for ${desiredSide} order`);
  } catch (error) {
    logger.error(`Error in ensureOneSideOnly for ${symbol}:`, error);
    throw error;
  }
}

/**
 * AsterDEX Broker implementation using official client
 */
export class AsterdexBroker {
  constructor(config, databaseClient = null) {
    this.config = config;
    this.client = new AsterdexClient(config);
    this.positions = new Map();
    this.orders = new Map();
    this.levelsManager = databaseClient ? new TradeLevelsManager(databaseClient) : null;
    this.databaseClient = databaseClient; // Store database client for direct access
  }

  /**
   * Get position by symbol
   */
  async getPositionBySymbol(symbol) {
    try {
      const positions = await this.client.getPositions();
      const position = positions.find(p => p.symbol === symbol);
      
      if (!position || parseFloat(position.positionAmt || position.pa || '0') === 0) {
        return null;
      }

      const positionAmt = parseFloat(position.positionAmt || position.pa || '0');
      const side = positionAmt > 0 ? 'long' : 'short';
      const size = Math.abs(positionAmt);

      return {
        symbol: position.symbol,
        side: side,
        size: size,
        entryPrice: parseFloat(position.entryPrice || position.ep || '0'),
        leverage: parseFloat(position.leverage || position.l || '1'),
        pnl: parseFloat(position.unrealizedPnl || position.up || '0'),
        markPrice: parseFloat(position.markPrice || position.mp || '0')
      };
    } catch (error) {
      logger.error(`Failed to get position for ${symbol}:`, error);
      return null;
    }
  }

  /**
   * Get all positions with database synchronization
   */
  async getPositions() {
    try {
      // The wrapper client already returns filtered and formatted positions
      const activePositions = await this.client.getPositions();
      
      // Convert side from uppercase to lowercase for consistency
      const formattedPositions = activePositions.map(p => ({
        ...p,
        side: p.side.toLowerCase() // Convert LONG/SHORT to long/short
      }));

      // Sync positions with database
      await this.syncPositionsWithDatabase(formattedPositions);
      
      return formattedPositions;
    } catch (error) {
      logger.error('Failed to get positions:', error);
      return [];
    }
  }

  /**
   * Synchronize positions with database
   * - Save new positions to database
   * - Delete closed positions from database
   */
  async syncPositionsWithDatabase(activePositions) {
    if (!this.databaseClient) {
      logger.warn('No database client available for position sync');
      return;
    }

    try {
      // Get current database positions
      const dbPositions = await this.getDatabasePositions();
      const activeSymbols = new Set(activePositions.map(p => p.symbol));

      // 1. Save new positions to database
      for (const position of activePositions) {
        const existingDbPosition = dbPositions.find(db => 
          db.symbol === this.convertSymbolForDatabase(position.symbol) && 
          db.status === 'opened'
        );

        if (!existingDbPosition) {
          // New position - save to database
          logger.info(`💾 Saving new position to database: ${position.symbol} ${position.side}`);
          
          await this.databaseClient.logTrade({
            symbol: this.convertSymbolForDatabase(position.symbol),
            side: position.side,
            leverage: position.leverage,
            qty: position.size,
            entryPrice: position.entryPrice,
            stopLoss: null, // Will be set by AI decision
            takeProfit: null, // Will be set by AI decision
            liquidationPrice: position.liquidationPrice,
            rationale: 'Position opened via exchange',
            totalFees: 0,
            meta: {
              exchangePosition: true,
              markPrice: position.markPrice,
              pnl: position.pnl,
              notional: position.notional,
              syncedAt: new Date().toISOString()
            }
          });
        }
      }

      // 2. Delete closed positions from database
      for (const dbPosition of dbPositions) {
        const isStillActive = activeSymbols.has(this.convertSymbolForExchange(dbPosition.symbol));
        
        if (!isStillActive && dbPosition.status === 'opened') {
          // Position was closed - update database
          logger.info(`🗑️ Closing position in database: ${dbPosition.symbol}`);
          
          await this.closeDatabasePosition(dbPosition.id, {
            exitPrice: null, // Will be updated when we get actual exit price
            pnl: 0, // Will be updated when we get actual PnL
            reason: 'Position closed on exchange'
          });
        }
      }

    } catch (error) {
      logger.error('Failed to sync positions with database:', error);
    }
  }

  /**
   * Convert symbol for database storage (BTCUSDT -> BTC)
   */
  convertSymbolForDatabase(symbol) {
    return symbol.replace('USDT', '');
  }

  /**
   * Convert symbol for exchange operations (BTC -> BTCUSDT)
   */
  convertSymbolForExchange(symbol) {
    return symbol + 'USDT';
  }

  /**
   * Get positions from database
   */
  async getDatabasePositions() {
    if (!this.databaseClient) return [];
    
    try {
      const client = await this.databaseClient.pool.connect();
      const result = await client.query(
        'SELECT * FROM trades_log WHERE status = $1 ORDER BY created_at DESC',
        ['opened']
      );
      client.release();
      return result.rows;
    } catch (error) {
      logger.error('Failed to get database positions:', error);
      return [];
    }
  }

  /**
   * Close position in database
   */
  async closeDatabasePosition(positionId, closeData) {
    if (!this.databaseClient) return;
    
    try {
      const client = await this.databaseClient.pool.connect();
      const result = await client.query(
        `UPDATE trades_log 
         SET status = 'closed', 
             updated_at = now(), 
             exit_price = $2, 
             pnl = $3, 
             closed_at = now(),
             meta = meta || $4
         WHERE id = $1`,
        [
          positionId,
          closeData.exitPrice,
          closeData.pnl,
          JSON.stringify({
            closeReason: closeData.reason,
            closedAt: new Date().toISOString()
          })
        ]
      );
      client.release();
      
      logger.info(`✅ Position ${positionId} closed in database`);
      
      // Save balance snapshot after closing position
      try {
        const currentBalance = await this.databaseClient.getCurrentBalance();
        const totalPnl = currentBalance - 5000; // Starting balance is $5000
        await this.databaseClient.saveBalanceSnapshot(currentBalance, totalPnl);
        logger.info(`💰 Balance snapshot saved after position close: $${currentBalance.toFixed(2)} (PnL: $${totalPnl.toFixed(2)})`);
      } catch (balanceError) {
        logger.error('Failed to save balance snapshot:', balanceError);
        // Don't fail the close operation
      }
    } catch (error) {
      logger.error('Failed to close position in database:', error);
    }
  }

  /**
   * Place order with position exclusivity enforcement
   */
  async placeOrder(args) {
    const { symbol, side, qty, leverage, entry, limit_price, stop_loss, take_profit, invalidation, rationale, confidence } = args;
    
    logger.info(`Placing ${side} order for ${symbol}: ${qty} @ ${entry} (confidence: ${confidence})`);
    
    // Enforce position exclusivity
    await ensureOneSideOnly(symbol, side, this);
    
    try {
      // Use the official client to place the order
      const result = await this.client.placeOrder({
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
      });

      // Store order for tracking
      this.orders.set(result.id, result);

      // Save trade levels to database if levels manager is available
      if (this.levelsManager && (stop_loss || take_profit)) {
        try {
          // Get current price for entry price
          const ticker = await this.client.getTicker(symbol);
          const entryPrice = parseFloat(ticker.lastPrice);

          await this.levelsManager.saveTradeLevels({
            orderId: result.id,
            symbol,
            side,
            entryPrice,
            stopLoss: stop_loss,
            takeProfit: take_profit,
            leverage,
            qty,
            rationale,
            meta: {
              entry,
              limit_price,
              confidence,
              invalidation
            }
          });
        } catch (dbError) {
          logger.error('Failed to save trade levels to database:', dbError);
          // Don't fail the order if database save fails
        }
      }
      
      logger.info(`Order placed successfully: ${result.id}`);
      return result;
    } catch (error) {
      logger.error(`Failed to place order for ${symbol}:`, error);
      throw error;
    }
  }

  /**
   * Close position
   */
  async closePosition(symbol, reason) {
    try {
      logger.info(`Closing position for ${symbol}: ${reason}`);
      
      const result = await this.client.closePosition(symbol, reason);
      
      if (result.success) {
        logger.info(`Position closed successfully for ${symbol}`);
        
        // Update database if levels manager is available
        if (this.levelsManager) {
          try {
            // Get current price for exit price
            const ticker = await this.client.getTicker(symbol);
            const exitPrice = parseFloat(ticker.lastPrice);
            
            // Find the trade in database and close it
            const activeLevels = await this.levelsManager.getActiveLevels();
            const symbolTrade = activeLevels.find(level => level.symbol === symbol);
            
            if (symbolTrade) {
              // Calculate PnL (simplified)
              const pnl = symbolTrade.side === 'long' 
                ? (exitPrice - symbolTrade.entryPrice) * symbolTrade.qty
                : (symbolTrade.entryPrice - exitPrice) * symbolTrade.qty;
              
              await this.levelsManager.closeTrade(
                symbolTrade.id, 
                reason, 
                exitPrice, 
                pnl
              );
              
              logger.info(`💾 Trade closed in database: ${symbolTrade.id}`);
            }
          } catch (dbError) {
            logger.error('Failed to update database on position close:', dbError);
            // Don't fail the close if database update fails
          }
        }
        
        // Remove from positions map
        this.positions.delete(symbol);
      } else {
        logger.error(`Failed to close position for ${symbol}: ${result.error}`);
      }
      
      return result;
    } catch (error) {
      logger.error(`Error closing position for ${symbol}:`, error);
      return {
        success: false,
        error: error.message
      };
    }
  }

  /**
   * Get account information
   */
  async getAccountInfo() {
    try {
      return await this.client.getAccountInfo();
    } catch (error) {
      logger.error('Failed to get account info:', error);
      throw error;
    }
  }

  /**
   * Test connection
   */
  async testConnection() {
    try {
      return await this.client.testConnection();
    } catch (error) {
      logger.error('Connection test failed:', error);
      return false;
    }
  }

  /**
   * Get ticker price
   */
  async getTicker(symbol) {
    try {
      return await this.client.getTicker(symbol);
    } catch (error) {
      logger.error(`Failed to get ticker for ${symbol}:`, error);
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
   * Check trade levels and close positions if levels are hit
   * @param {string} symbol - Trading symbol to check
   * @returns {Promise<Array>} Array of closed trades
   */
  async checkAndCloseLevels(symbol) {
    try {
      if (!this.levelsManager) {
        logger.warn('Levels manager not available, skipping level checks');
        return [];
      }

      // Get current price
      const ticker = await this.client.getTicker(symbol);
      const currentPrice = parseFloat(ticker.lastPrice);

      // Check if any levels are hit
      const hitLevels = await this.levelsManager.checkLevelsHit(symbol, currentPrice);
      
      if (hitLevels.length === 0) {
        return [];
      }

      const closedTrades = [];

      // Close each trade that hit its level
      for (const level of hitLevels) {
        try {
          logger.warn(`🚨 Closing ${level.symbol} ${level.side} - ${level.hitType} hit at ${level.hitPrice}`);
          
          // Close the position
          const closeResult = await this.closePosition(level.symbol, `${level.hitType} level hit`);
          
          if (closeResult.success) {
            closedTrades.push({
              tradeId: level.id,
              symbol: level.symbol,
              side: level.side,
              hitType: level.hitType,
              hitPrice: level.hitPrice,
              reason: `${level.hitType} level hit`
            });
          }
        } catch (error) {
          logger.error(`Failed to close trade ${level.id} after level hit:`, error);
        }
      }

      return closedTrades;

    } catch (error) {
      logger.error(`Failed to check levels for ${symbol}:`, error);
      return [];
    }
  }

  /**
   * Get trade statistics
   * @returns {Promise<Object>} Trade statistics
   */
  async getTradeStats() {
    try {
      if (!this.levelsManager) {
        return null;
      }
      return await this.levelsManager.getTradeStats();
    } catch (error) {
      logger.error('Failed to get trade stats:', error);
      return null;
    }
  }
}

/**
 * Create AsterDEX broker instance
 */
export function createAsterdexBroker(config, databaseClient = null) {
  return new AsterdexBroker(config, databaseClient);
}
