import express from 'express';
import { DatabaseClient } from '../database/client.js';
import { createApp } from './routes.js';
import { loadConfig } from '../config/config.js';
import { logger } from '../utils/logger.js';
import priceService from '../services/priceService.js';

async function startAPIServer() {
  try {
    logger.info('Starting API Server...');
    
    const config = loadConfig();
    const databaseClient = new DatabaseClient(config);
    await databaseClient.initialize();
    
    const isConnected = await databaseClient.testConnection();
    if (!isConnected) {
      throw new Error('Database connection failed');
    }
    
    logger.info('Database connected successfully');
    
    priceService.start();
    logger.info('Price service started');
    
    const app = createApp(databaseClient);
    const port = config.API_PORT || 3000;
    
    const server = app.listen(port, () => {
      logger.info(`API Server running on port ${port}`);
    });
    
    const gracefulShutdown = async (signal) => {
      logger.info(`Received ${signal}, shutting down gracefully...`);
      
      server.close(async () => {
        logger.info('HTTP server closed');
        
        try {
          // Stop price service
          priceService.stop();
          logger.info('Price service stopped');
          
          await databaseClient.close();
          logger.info('Database connection closed');
          process.exit(0);
        } catch (error) {
          logger.error('Error during shutdown:', error);
          process.exit(1);
        }
      });
    };
    
    process.on('SIGINT', () => gracefulShutdown('SIGINT'));
    process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
    
    // Handle uncaught exceptions
    process.on('uncaughtException', (error) => {
      logger.error('Uncaught exception:', error);
      process.exit(1);
    });
    
    process.on('unhandledRejection', (reason, promise) => {
      logger.error('Unhandled rejection at:', promise, 'reason:', reason);
      process.exit(1);
    });
    
    return { app, server, databaseClient };
    
  } catch (error) {
    logger.error('Failed to start API server:', error);
    process.exit(1);
  }
}

const isMainModule = import.meta.url === `file://${process.argv[1]}` || 
                     import.meta.url.endsWith(process.argv[1]) ||
                     process.argv[1].endsWith('server.js');

if (isMainModule) {
  startAPIServer().catch(error => {
    logger.error('Fatal error:', error);
    process.exit(1);
  });
}

export { startAPIServer };








