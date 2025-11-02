/**
 * Level Monitor
 * Monitors stop loss and take profit levels every 3 minutes
 * Automatically closes positions when levels are hit
 */

import cron from 'node-cron';
import { logger } from '../utils/logger.js';

export class LevelMonitor {
  constructor(broker, symbols = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'ASTERUSDT', 'XRPUSDT']) {
    this.broker = broker;
    this.symbols = symbols;
    this.isRunning = false;
    this.cronJob = null;
    this.lastCheck = null;
    this.totalChecks = 0;
    this.totalCloses = 0;
  }

  /**
   * Start monitoring levels
   */
  start() {
    if (this.isRunning) {
      logger.warn('Level monitor is already running');
      return;
    }

    logger.info('🔍 Starting level monitor - checking every 3 minutes');
    this.isRunning = true;

    // Schedule checks every 3 minutes
    this.cronJob = cron.schedule('*/3 * * * *', async () => {
      await this.checkAllLevels();
    }, {
      scheduled: true,
      timezone: 'UTC'
    });

    // Run initial check
    setTimeout(() => {
      this.checkAllLevels();
    }, 5000); // Wait 5 seconds after start

    logger.info('✅ Level monitor started successfully');
  }

  /**
   * Stop monitoring levels
   */
  stop() {
    if (!this.isRunning) {
      logger.warn('Level monitor is not running');
      return;
    }

    if (this.cronJob) {
      this.cronJob.destroy();
      this.cronJob = null;
    }

    this.isRunning = false;
    logger.info('🛑 Level monitor stopped');
  }

  /**
   * Check levels for all symbols
   */
  async checkAllLevels() {
    try {
      this.totalChecks++;
      this.lastCheck = new Date();
      
      logger.info(`🔍 Checking levels for ${this.symbols.length} symbols (check #${this.totalChecks})`);

      let totalClosed = 0;

      for (const symbol of this.symbols) {
        try {
          const closedTrades = await this.broker.checkAndCloseLevels(symbol);
          
          if (closedTrades.length > 0) {
            totalClosed += closedTrades.length;
            logger.warn(`🚨 ${closedTrades.length} trade(s) closed for ${symbol} due to level hits`);
            
            closedTrades.forEach(trade => {
              logger.warn(`   ${trade.symbol} ${trade.side}: ${trade.hitType} hit at ${trade.hitPrice}`);
            });
          }
        } catch (error) {
          logger.error(`Failed to check levels for ${symbol}:`, error);
        }
      }

      this.totalCloses += totalClosed;

      if (totalClosed > 0) {
        logger.warn(`📊 Level check complete: ${totalClosed} trades closed across all symbols`);
      } else {
        logger.info(`✅ Level check complete: No levels hit for any symbol`);
      }

      // Log statistics
      logger.info(`📈 Monitor stats: ${this.totalChecks} checks, ${this.totalCloses} total closes`);

    } catch (error) {
      logger.error('Failed to check all levels:', error);
    }
  }

  /**
   * Get monitoring statistics
   */
  getStats() {
    return {
      isRunning: this.isRunning,
      totalChecks: this.totalChecks,
      totalCloses: this.totalCloses,
      lastCheck: this.lastCheck,
      symbols: this.symbols
    };
  }

  /**
   * Force check levels for a specific symbol
   */
  async forceCheckSymbol(symbol) {
    try {
      logger.info(`🔍 Force checking levels for ${symbol}`);
      const closedTrades = await this.broker.checkAndCloseLevels(symbol);
      
      if (closedTrades.length > 0) {
        logger.warn(`🚨 ${closedTrades.length} trade(s) closed for ${symbol}`);
        closedTrades.forEach(trade => {
          logger.warn(`   ${trade.symbol} ${trade.side}: ${trade.hitType} hit at ${trade.hitPrice}`);
        });
      } else {
        logger.info(`✅ No levels hit for ${symbol}`);
      }

      return closedTrades;

    } catch (error) {
      logger.error(`Failed to force check levels for ${symbol}:`, error);
      return [];
    }
  }

  /**
   * Get active trade levels for monitoring
   */
  async getActiveLevels() {
    try {
      if (!this.broker.levelsManager) {
        logger.warn('Levels manager not available');
        return [];
      }

      return await this.broker.levelsManager.getActiveLevels();

    } catch (error) {
      logger.error('Failed to get active levels:', error);
      return [];
    }
  }

  /**
   * Get trade statistics
   */
  async getTradeStats() {
    try {
      return await this.broker.getTradeStats();
    } catch (error) {
      logger.error('Failed to get trade stats:', error);
      return null;
    }
  }
}

