/**
 * Trading Loop Scheduler
 * Main 3-minute trading loop that orchestrates the entire trading process
 */

import dotenv from 'dotenv';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

// Load environment variables first
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const envPath = join(__dirname, '../.env');
dotenv.config({ path: envPath });

import cron from 'node-cron';
import { logger } from '../utils/logger.js';
import { DatabaseClient } from '../database/client.js';
import { loadConfig } from '../config/config.js';
import { AsterdexClient } from '../clients/asterdexWrapper.js';
import { MEXCClient } from '../clients/mexc.js';
import { StatePayloadBuilder } from '../state/buildStatePayload.js';
import { DecisionEngine } from '../agent/decide.js';
import { DecisionExecutor } from '../executor/executeDecision.js';

export class TradingLoop {
  constructor(config = null, sharedDatabaseClient = null) {
    this.config = config;
    this.asterdexClient = null;
    this.mexcClient = null;
    this.stateBuilder = null;
    this.decisionEngine = null;
    this.executor = null;
    this.databaseClient = sharedDatabaseClient;
    this.isRunning = false;
    this.lastExecution = null;
    this.executionCount = 0;
    this.cronJob = null;
    this.startTime = Date.now();
    this.lastTradeActionTime = null; // Track last trade action (open/close) for timer reset
  }

  /**
   * Initialize the trading loop
   */
  async initialize() {
    try {
      logger.info('Initializing trading loop...');
      
      // Load configuration if not provided
      if (!this.config) {
        this.config = loadConfig();
        logger.info('Configuration loaded');
      } else {
        logger.info('Using provided configuration');
      }
      
      // Initialize clients
      this.asterdexClient = new AsterdexClient(this.config);
      this.mexcClient = new MEXCClient(this.config);
      logger.info('API clients initialized');
      
      // Initialize state builder
      this.stateBuilder = new StatePayloadBuilder(this.config, this.asterdexClient, this.mexcClient, this, this.databaseClient);
      logger.info('State builder initialized');
      
      // Initialize decision engine with database client
      this.decisionEngine = new DecisionEngine(this.config, this.databaseClient);
      logger.info('Decision engine initialized');
      
      // Initialize database client if not provided
      if (!this.databaseClient) {
        this.databaseClient = new DatabaseClient(this.config);
        await this.databaseClient.initialize();
        logger.info('Database client initialized');
      } else {
        logger.info('Using shared database client');
      }
      
      // Initialize executor
      this.executor = new DecisionExecutor(this.config, this.asterdexClient, this.databaseClient, this);
      logger.info('Executor initialized');
      
      // Test connections
      await this.testConnections();
      
      logger.info('Trading loop initialized successfully');
      return true;
    } catch (error) {
      logger.error('Failed to initialize trading loop:', error);
      return false;
    }
  }

  /**
   * Test API connections
   */
  async testConnections() {
    try {
      logger.info('Testing API connections...');
      
      const asterdexConnected = await this.asterdexClient.testConnection();
      const mexcConnected = await this.mexcClient.testConnection();
      
      if (!asterdexConnected) {
        logger.warn('Asterdex connection test failed - using mock data');
      }
      
      if (!mexcConnected) {
        logger.warn('MEXC connection test failed - using mock data');
      }
      
      logger.info('API connection tests completed');
    } catch (error) {
      logger.warn('Error testing connections:', error);
    }
  }

  /**
   * Start the trading loop
   */
  start() {
    if (this.isRunning) {
      logger.warn('Trading loop is already running');
      return;
    }

    logger.info('Starting trading loop with 3-minute intervals');
    this.isRunning = true;

    // Schedule every 3 minutes
    this.cronJob = cron.schedule('*/3 * * * *', () => {
      this.executeTradingCycle();
    }, {
      scheduled: false
    });

    this.cronJob.start();
    
    // Execute immediately on startup
    logger.info('Executing initial trading cycle...');
    this.executeTradingCycle();
    
    logger.info('Trading loop started successfully');
  }

  /**
   * Stop the trading loop
   */
  stop() {
    if (!this.isRunning) {
      logger.warn('Trading loop is not running');
      return;
    }

    logger.info('Stopping trading loop');
    this.isRunning = false;

    if (this.cronJob) {
      this.cronJob.stop();
      this.cronJob = null;
    }

    logger.info('Trading loop stopped');
  }

  /**
   * Execute a single trading cycle
   */
  async executeTradingCycle() {
    const cycleStart = Date.now();
    this.executionCount++;
    
    try {
      logger.info(`=== TRADING CYCLE #${this.executionCount} STARTED ===`);
      
      // Step 0: Check and execute TP/SL targets
      await this.checkTPSLTargets();
      
      // Step 1: Build state payload
      logger.info('Step 1: Building state payload...');
      const statePayload = await this.stateBuilder.buildStatePayload();
      logger.info('State payload built successfully');
      
      // Step 2: Get AI decision
      logger.info('Step 2: Getting AI decision...');
      const decision = await this.decisionEngine.processDecision(statePayload);
      logger.info(`AI decision: ${decision.type} with ${decision.actions?.length || 0} actions`);
      
      // Log prompt exchange to database
      await this.logPromptExchange(statePayload, decision);
      
      // Step 3: Execute decision directly
      logger.info('Step 3: Executing decision...');
      const executionResult = await this.executor.executeDecision(decision);
      logger.info(`Execution result: ${executionResult.executed}/${executionResult.total} actions executed`);
      
      // Update last execution time
      this.lastExecution = new Date();
      const cycleDuration = Date.now() - cycleStart;
      
      logger.info(`=== TRADING CYCLE #${this.executionCount} COMPLETED in ${cycleDuration}ms ===`);
      
      // Log cycle summary
      this.logCycleSummary(decision, executionResult, cycleDuration);
      
    } catch (error) {
      logger.error(`Error in trading cycle #${this.executionCount}:`, error);
      
      // Continue running despite errors
      this.lastExecution = new Date();
    }
  }


  /**
   * Check and execute TP/SL targets
   */
  async checkTPSLTargets() {
    try {
      // Get all active TP/SL targets from database
      const activeTargets = await this.databaseClient.getActiveTPSLTargets();
      
      if (activeTargets.length === 0) {
        return; // No targets to monitor
      }
      
      logger.info(`🔍 Checking ${activeTargets.length} active TP/SL target(s)`);
      
      // Check each target
      for (const target of activeTargets) {
        // Store symbol for error logging
        const targetSymbol = target.symbol;
        
        try {
          // Ensure symbol is in correct format (e.g., SOLUSDT not SOL)
          // If symbol doesn't end with USDT, add it
          const exchangeSymbol = targetSymbol.endsWith('USDT') 
            ? targetSymbol 
            : targetSymbol + 'USDT';
          
          // Get current market price
          const ticker = await this.asterdexClient.getTicker(exchangeSymbol);
          const currentPrice = ticker.lastPrice;
          
          // Check if TP/SL levels are hit
          let shouldClose = false;
          let closeReason = '';
          
          if (target.take_profit) {
            // For long positions: close if price >= take_profit
            // For short positions: close if price <= take_profit
            const tpHit = target.side === 'long' 
              ? currentPrice >= target.take_profit 
              : currentPrice <= target.take_profit;
            
            if (tpHit) {
              shouldClose = true;
              closeReason = `Take Profit hit at ${target.take_profit} (current: ${currentPrice})`;
              logger.info(`✅ TP hit for ${targetSymbol}: ${closeReason}`);
            }
          }
          
          if (!shouldClose && target.stop_loss) {
            // For long positions: close if price <= stop_loss
            // For short positions: close if price >= stop_loss
            const slHit = target.side === 'long'
              ? currentPrice <= target.stop_loss
              : currentPrice >= target.stop_loss;
            
            if (slHit) {
              shouldClose = true;
              closeReason = `Stop Loss hit at ${target.stop_loss} (current: ${currentPrice})`;
              logger.info(`⚠️  SL hit for ${targetSymbol}: ${closeReason}`);
            }
          }
          
          // If TP/SL is hit, close the position
          if (shouldClose) {
            logger.warn(`🚨 Closing ${targetSymbol} position: ${closeReason}`);
            
            // Close the position using the executor (use exchangeSymbol for API call)
            await this.executor.executeClosePosition({
              symbol: exchangeSymbol,
              reason: closeReason,
              autoClose: true // Flag to indicate automatic closure
            });
            
            // Clear TP/SL targets from database
            await this.databaseClient.clearTPSLTargets(targetSymbol);
            
            logger.info(`✅ Position closed and TP/SL cleared for ${targetSymbol}`);
          }
          
        } catch (error) {
          logger.error(`Error checking TP/SL for ${targetSymbol}:`, error);
        }
      }
      
    } catch (error) {
      logger.error('Error checking TP/SL targets:', error);
    }
  }

  /**
   * Update last trade action time (for timer reset)
   * @param {string} action - Trade action ('open' or 'close')
   * @param {string} symbol - Trading symbol
   */
  updateLastTradeActionTime(action, symbol) {
    this.lastTradeActionTime = Date.now();
    logger.info(`Updated last trade action time: ${action} ${symbol}`);
  }

  /**
   * Log prompt exchange to database
   * @param {string} statePayload - State payload sent to LLM
   * @param {Object} decision - Decision object from LLM
   */
  async logPromptExchange(statePayload, decision) {
    try {
      if (!this.databaseClient) {
        logger.warn('Database client not initialized, skipping prompt logging');
        return;
      }
      
      const promptData = {
        model: 'deepseek-reasoner',
        promptText: statePayload,
        responseText: decision.rawResponse || JSON.stringify(decision),
        meta: {
          invocationCount: this.executionCount,
          decisionType: decision.type,
          actionCount: decision.actions?.length || 0,
          timestamp: new Date().toISOString()
        }
      };
      
      await this.databaseClient.logPrompt(promptData);
      logger.info('Prompt exchange logged to database');
    } catch (error) {
      logger.error('Failed to log prompt exchange:', error);
      // Don't throw - continue trading even if logging fails
    }
  }

  /**
   * Log cycle summary
   * @param {Object} decision - Decision object
   * @param {Object} executionResult - Execution result
   * @param {number} cycleDuration - Cycle duration in ms
   */
  logCycleSummary(decision, executionResult, cycleDuration) {
    const summary = {
      cycle: this.executionCount,
      duration: cycleDuration,
      decisionType: decision.type,
      actionCount: decision.actions?.length || 0,
      executed: executionResult.executed,
      total: executionResult.total,
      success: executionResult.success
    };
    
    logger.info('Cycle Summary:', summary);
    
    // Log individual action results
    if (executionResult.results && executionResult.results.length > 0) {
      executionResult.results.forEach((result, index) => {
        logger.info(`Action ${index + 1}: ${result.action} - ${result.success ? 'SUCCESS' : 'FAILED'}`, 
          result.error ? { error: result.error } : {});
      });
    }
  }

  /**
   * Force execute a trading cycle (for testing)
   */
  async forceExecute() {
    logger.info('Force executing trading cycle');
    await this.executeTradingCycle();
  }

  /**
   * Get trading loop status
   * @returns {Object} Status information
   */
  getStatus() {
    return {
      isRunning: this.isRunning,
      lastExecution: this.lastExecution,
      executionCount: this.executionCount,
      uptime: Date.now() - this.startTime,
      config: {
        tradingEnabled: this.config?.TRADING_ENABLED === 'true',
        accountValue: this.config?.ACCOUNT_VALUE_USD,
        maxAccountRisk: this.config?.MAX_ACCOUNT_RISK_PCT,
        perTradeRisk: this.config?.PER_TRADE_RISK_PCT
      },
      components: {
        stateBuilder: !!this.stateBuilder,
        decisionEngine: !!this.decisionEngine,
        executor: !!this.executor,
        asterdexClient: !!this.asterdexClient,
        mexcClient: !!this.mexcClient
      }
    };
  }

  /**
   * Get detailed status for debugging
   * @returns {Object} Detailed status
   */
  getDetailedStatus() {
    const status = this.getStatus();
    
    if (this.decisionEngine) {
      status.decisionEngine = this.decisionEngine.getStatus();
    }
    
    if (this.executor) {
      status.executor = this.executor.getStatus();
    }
    
    return status;
  }
}

/**
 * Main execution function
 */
async function main() {
  try {
    const tradingLoop = new TradingLoop();
    
    const initialized = await tradingLoop.initialize();
    if (!initialized) {
      logger.error('Failed to initialize trading loop, exiting');
      process.exit(1);
    }
    
    tradingLoop.start();
    logger.info('Trading loop started successfully');
    
    // Handle graceful shutdown
    process.on('SIGINT', async () => {
      logger.info('Received SIGINT, shutting down gracefully...');
      tradingLoop.stop();
      process.exit(0);
    });
    
    process.on('SIGTERM', async () => {
      logger.info('Received SIGTERM, shutting down gracefully...');
      tradingLoop.stop();
      process.exit(0);
    });
    
    // Keep process alive
    process.on('uncaughtException', (error) => {
      logger.error('Uncaught exception:', error);
      process.exit(1);
    });
    
    process.on('unhandledRejection', (reason, promise) => {
      logger.error('Unhandled rejection at:', promise, 'reason:', reason);
      process.exit(1);
    });
    
    // Export for testing
    global.tradingLoop = tradingLoop;
    
  } catch (error) {
    logger.error('Fatal error:', error);
    process.exit(1);
  }
}

const isMainModule = import.meta.url === `file://${process.argv[1]}` || 
                     import.meta.url.endsWith(process.argv[1]) ||
                     process.argv[1].endsWith('loop.js');

if (isMainModule) {
  main().catch(error => {
    logger.error('Fatal error:', error);
    process.exit(1);
  });
}

