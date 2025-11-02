import dotenv from 'dotenv';
dotenv.config();

import { loadConfig } from './config/config.js';
import { createAsterdexBroker } from './broker/asterdexBroker.js';
import { DatabaseClient } from './database/client.js';
import { DeepSeekAI } from './ai/deepseek.js';
import { StateGenerator } from './data/stateGenerator.js';
import { TradingLoop } from './trading/tradingLoop.js';
import { LevelMonitor } from './monitoring/levelMonitor.js';
import { logger } from './utils/logger.js';

class TradingBot {
  constructor() {
    this.config = null;
    this.databaseClient = null;
    this.broker = null;
    this.ai = null;
    this.stateGenerator = null;
    this.tradingLoop = null;
    this.levelMonitor = null;
  }

  async initialize() {
    try {
      logger.info('Initializing Trading Bot...');

      this.config = loadConfig();
      logger.info('Configuration loaded');

      this.databaseClient = new DatabaseClient(this.config);
      await this.databaseClient.initialize();
      logger.info('Database initialized');

      this.broker = createAsterdexBroker(this.config, this.databaseClient);
      logger.info('Broker initialized');

      this.ai = new DeepSeekAI(this.config);
      logger.info('AI connection established');

      this.stateGenerator = new StateGenerator(this.config);
      logger.info('State generator initialized');

      this.tradingLoop = new TradingLoop(this.config, this.broker, this.ai, this.stateGenerator);
      logger.info('Trading loop initialized');

      this.levelMonitor = new LevelMonitor(this.broker);
      logger.info('Level monitor initialized');

      logger.info('Trading bot initialized successfully');
      return true;

    } catch (error) {
      logger.error('Failed to initialize trading bot:', error);
      return false;
    }
  }

  async start() {
    try {
      if (!this.tradingLoop) {
        throw new Error('Trading bot not initialized');
      }

      logger.info('Starting trading bot...');
      this.tradingLoop.start();
      this.levelMonitor.start();
      
      logger.info('Trading bot started successfully');
      logger.info(`Trading enabled: ${this.config.TRADING_ENABLED}`);
      logger.info(`Account value: $${this.config.ACCOUNT_VALUE_USD}`);
      logger.info(`Max account risk: ${this.config.MAX_ACCOUNT_RISK_PCT}%`);
      logger.info(`Per trade risk: ${this.config.PER_TRADE_RISK_PCT}%`);

      return true;
    } catch (error) {
      logger.error('Failed to start trading bot:', error);
      return false;
    }
  }

  async stop() {
    try {
      if (this.tradingLoop) {
        this.tradingLoop.stop();
        logger.info('Trading loop stopped');
      }
      
      if (this.levelMonitor) {
        this.levelMonitor.stop();
        logger.info('Level monitor stopped');
      }
      
      logger.info('Trading bot stopped');
      return true;
    } catch (error) {
      logger.error('Failed to stop trading bot:', error);
      return false;
    }
  }

  getStatus() {
    if (!this.tradingLoop) {
      return { initialized: false };
    }

    return {
      initialized: true,
      ...this.tradingLoop.getStatus(),
      config: {
        tradingEnabled: this.config.TRADING_ENABLED,
        accountValue: this.config.ACCOUNT_VALUE_USD,
        maxAccountRisk: this.config.MAX_ACCOUNT_RISK_PCT,
        perTradeRisk: this.config.PER_TRADE_RISK_PCT
      }
    };
  }

  async forceExecute() {
    if (!this.tradingLoop) {
      throw new Error('Trading bot not initialized');
    }
    
    await this.tradingLoop.forceExecute();
  }
}

async function main() {
  logger.info('Starting Trading Bot...');
  
  const bot = new TradingBot();

  const initialized = await bot.initialize();
  if (!initialized) {
    logger.error('Failed to initialize bot, exiting');
    process.exit(1);
  }
  logger.info('Bot initialized successfully');

  const started = await bot.start();
  if (!started) {
    logger.error('Failed to start bot, exiting');
    process.exit(1);
  }
  logger.info('Bot started successfully');

  process.on('SIGINT', async () => {
    logger.info('Received SIGINT, shutting down gracefully...');
    await bot.stop();
    process.exit(0);
  });

  process.on('SIGTERM', async () => {
    logger.info('Received SIGTERM, shutting down gracefully...');
    await bot.stop();
    process.exit(0);
  });

  process.on('uncaughtException', (error) => {
    logger.error('Uncaught exception:', error);
    process.exit(1);
  });

  process.on('unhandledRejection', (reason, promise) => {
    logger.error('Unhandled rejection at:', promise, 'reason:', reason);
    process.exit(1);
  });

  global.tradingBot = bot;
}

const isMainModule = import.meta.url === `file://${process.argv[1]}` || 
                     import.meta.url.endsWith(process.argv[1]) ||
                     process.argv[1].endsWith('index.js');

if (isMainModule) {
  main().catch(error => {
    logger.error('Fatal error:', error);
    process.exit(1);
  });
}

export { TradingBot };
