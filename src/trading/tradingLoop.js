/**
 * Main trading loop with 3-minute intervals
 * Orchestrates AI decision making and order execution
 */

import cron from 'node-cron';
import { logger } from '../utils/logger.js';

export class TradingLoop {
  constructor(config, broker, ai, stateGenerator) {
    this.config = config;
    this.broker = broker;
    this.ai = ai;
    this.stateGenerator = stateGenerator;
    this.isRunning = false;
    this.lastExecution = null;
    this.executionCount = 0;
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

    // Run immediately on start
    this.executeTradingCycle();

    // Schedule every 3 minutes
    this.cronJob = cron.schedule('*/3 * * * *', () => {
      this.executeTradingCycle();
    }, {
      scheduled: false
    });

    this.cronJob.start();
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
  }

  /**
   * Execute a single trading cycle
   */
  async executeTradingCycle() {
    const cycleStart = Date.now();
    this.executionCount++;
    
    try {
      logger.info(`=== TRADING CYCLE #${this.executionCount} STARTED ===`);
      
      // Generate state payload
      const statePayload = await this.stateGenerator.generateStatePayload(this.broker);
      
      // Get AI decision
      const toolCalls = await this.ai.processTradingDecision(statePayload);
      
      // Execute tool calls
      await this.executeToolCalls(toolCalls);
      
      this.lastExecution = new Date();
      const cycleDuration = Date.now() - cycleStart;
      
      logger.info(`=== TRADING CYCLE #${this.executionCount} COMPLETED in ${cycleDuration}ms ===`);
      
    } catch (error) {
      logger.error(`Error in trading cycle #${this.executionCount}:`, error);
      
      // Continue running despite errors
      this.lastExecution = new Date();
    }
  }

  /**
   * Execute tool calls from AI
   */
  async executeToolCalls(toolCalls) {
    if (!toolCalls || toolCalls.length === 0) {
      logger.info('No tool calls to execute');
      return;
    }

    logger.info(`Executing ${toolCalls.length} tool calls`);

    for (const toolCall of toolCalls) {
      try {
        await this.executeToolCall(toolCall);
      } catch (error) {
        logger.error(`Error executing tool call ${toolCall.function.name}:`, error);
        // Continue with other tool calls
      }
    }
  }

  /**
   * Execute a single tool call
   */
  async executeToolCall(toolCall) {
    const { name, arguments: args } = toolCall.function;
    
    logger.info(`Executing tool: ${name}`, args);

    switch (name) {
      case 'get_positions':
        const positions = await this.broker.getPositions();
        logger.info(`Retrieved ${positions.length} positions`);
        break;

      case 'place_order':
        if (this.config.TRADING_ENABLED === 'true') {
          const order = await this.broker.placeOrder(args);
          logger.info(`Order placed: ${order.id}`);
        } else {
          logger.info('Trading disabled - order not placed:', args);
        }
        break;

      case 'close_position':
        if (this.config.TRADING_ENABLED === 'true') {
          const closeOrder = await this.broker.closePosition(args.symbol, args.reason);
          logger.info(`Position closed: ${args.symbol}`);
        } else {
          logger.info('Trading disabled - position not closed:', args);
        }
        break;

      case 'modify_orders':
        if (this.config.TRADING_ENABLED === 'true') {
          const modifiedOrders = await this.broker.modifyOrders(
            args.symbol, 
            args.stop_loss, 
            args.take_profit, 
            args.reason
          );
          logger.info(`Orders modified for ${args.symbol}`);
        } else {
          logger.info('Trading disabled - orders not modified:', args);
        }
        break;

      case 'flip_position':
        if (this.config.TRADING_ENABLED === 'true') {
          const flipOrder = await this.broker.flipPosition(args);
          logger.info(`Position flipped: ${args.symbol} to ${args.side}`);
        } else {
          logger.info('Trading disabled - position not flipped:', args);
        }
        break;

      case 'log_note':
        logger.info(`AI Note: ${args.reason}`, args.details || '');
        break;

      case 'set_risk':
        logger.info(`Risk parameters set: Account=${args.max_account_risk_pct}%, Trade=${args.per_trade_risk_pct}%`);
        // Update config (in real implementation, persist to database)
        this.config.MAX_ACCOUNT_RISK_PCT = args.max_account_risk_pct;
        this.config.PER_TRADE_RISK_PCT = args.per_trade_risk_pct;
        break;

      default:
        logger.warn(`Unknown tool call: ${name}`);
    }
  }

  /**
   * Get trading loop status
   */
  getStatus() {
    return {
      isRunning: this.isRunning,
      lastExecution: this.lastExecution,
      executionCount: this.executionCount,
      tradingEnabled: this.config.TRADING_ENABLED === 'true'
    };
  }

  /**
   * Force execute a trading cycle (for testing)
   */
  async forceExecute() {
    logger.info('Force executing trading cycle');
    await this.executeTradingCycle();
  }
}
