import dotenv from 'dotenv';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const envPath = join(__dirname, '../.env');
dotenv.config({ path: envPath });

import cron from 'node-cron';
import { TradingLoop } from './scheduler/loop.js';
import { DatabaseClient } from './database/client.js';
import { createApp } from './api/routes.js';
import { loadConfig } from './config/config.js';
import { logger } from './utils/logger.js';
import priceService from './services/priceService.js';

async function startCombinedServer() {
  try {
    logger.info('Starting Combined Trading Bot + API Server...');
    
    const config = loadConfig();
    const databaseClient = new DatabaseClient(config);
    await databaseClient.initialize();
    
    const isConnected = await databaseClient.testConnection();
    if (!isConnected) {
      throw new Error('Database connection failed');
    }
    
    logger.info('Database connected successfully');
    
    const tradingLoop = new TradingLoop(config, databaseClient);
    await tradingLoop.initialize();
    
    logger.info('Trading loop initialized');
    
    priceService.start();
    logger.info('Price service started');
    
    await tradingLoop.start();
    
    const balanceScheduler = cron.schedule('0 * * * *', async () => {
      try {
        logger.info('Running hourly balance snapshot...');
        const balance = await databaseClient.getCurrentBalance();
        const totalPnl = balance - 5000;
        await databaseClient.saveBalanceSnapshot(balance, totalPnl);
        logger.info(`Balance snapshot saved: $${balance.toFixed(2)} (PnL: $${totalPnl.toFixed(2)})`);
      } catch (error) {
        logger.error('Failed to save hourly balance snapshot:', error);
      }
    }, {
      scheduled: true,
      timezone: "UTC"
    });
    
    balanceScheduler.start();
    logger.info('Hourly balance tracker initialized');
    
    const app = createApp(databaseClient);
    const port = config.API_PORT || 3000;
    
    const server = app.listen(port, () => {
      logger.info(`API Server running on http://localhost:${port}`);
    });
    
    const gracefulShutdown = async (signal) => {
      logger.info(`Received ${signal}. Shutting down gracefully...`);
      
      if (balanceScheduler) {
        balanceScheduler.stop();
        logger.info('Balance scheduler stopped');
      }
      
      if (tradingLoop) {
        await tradingLoop.stop();
        logger.info('Trading loop stopped');
      }
      
      priceService.stop();
      logger.info('Price service stopped');
      
      server.close(() => {
        logger.info('HTTP server closed');
      });
      
      if (databaseClient) {
        await databaseClient.close();
        logger.info('Database connection closed');
      }
      
      process.exit(0);
    };
    
    process.on('SIGINT', () => gracefulShutdown('SIGINT'));
    process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
    
  } catch (error) {
    logger.error('Failed to start combined server:', error);
    process.exit(1);
  }
}

startCombinedServer();








