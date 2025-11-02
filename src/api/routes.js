import express from 'express';
import { logger } from '../utils/logger.js';
import priceService from '../services/priceService.js';

export function createRoutes(databaseClient) {
  const router = express.Router();
  
  const handleError = (res, error, message) => {
    logger.error(`${message}:`, error);
    res.status(500).json({
      error: message
    });
  };
  
  router.get('/v1/last-50/prompts', async (req, res) => {
    try {
      const prompts = await databaseClient.getLast50Prompts();
      
      res.json({
        success: true,
        count: prompts.length,
        data: prompts.map(prompt => ({
          id: prompt.id,
          created_at: prompt.created_at,
          model: prompt.model,
          prompt_text: prompt.prompt_text,
          response_text: prompt.response_text,
          meta: prompt.meta
        }))
      });
    } catch (error) {
      handleError(res, error, 'Failed to get last 50 prompts');
    }
  });
  
  router.get('/v1/last-50/trades', async (req, res) => {
    try {
      const trades = await databaseClient.getLast50Trades();
      
      res.json({
        success: true,
        count: trades.length,
        data: trades.map(trade => ({
          id: trade.id,
          created_at: trade.created_at,
          updated_at: trade.updated_at,
          symbol: trade.symbol,
          side: trade.side,
          leverage: trade.leverage,
          qty: trade.qty,
          entry_price: trade.entry_price,
          stop_loss: trade.stop_loss,
          take_profit: trade.take_profit,
          liquidation_price: trade.liquidation_price,
          status: trade.status,
          pnl: trade.pnl,
          rationale: trade.rationale,
          meta: trade.meta,
          exit_price: trade.exit_price,
          total_fees: trade.total_fees,
          closed_at: trade.closed_at
        }))
      });
    } catch (error) {
      handleError(res, error, 'Failed to get last 50 trades');
    }
  });
  
  router.get('/v1/last-50/trades-table', async (req, res) => {
    try {
      const trades = await databaseClient.getLast50TradesTable();
      
      res.json({
        success: true,
        count: trades.length,
        data: trades.map(trade => ({
          id: trade.id,
          side: trade.side,
          coin: trade.coin,
          entry_price: trade.entry_price,
          exit_price: trade.exit_price,
          quantity: trade.quantity,
          holding_time: trade.holding_time,
          notional_entry: trade.notional_entry,
          notional_exit: trade.notional_exit,
          total_fees: trade.total_fees,
          net_pnl: trade.net_pnl,
          created_at: trade.created_at,
          updated_at: trade.updated_at
        }))
      });
    } catch (error) {
      handleError(res, error, 'Failed to get last 50 trades table');
    }
  });
  
  router.get('/v1/stats', async (req, res) => {
    try {
      const stats = await databaseClient.getStats();
      
      res.json({
        success: true,
        data: stats
      });
    } catch (error) {
      handleError(res, error, 'Failed to get database stats');
    }
  });
  
  router.get('/v1/balance-history', async (req, res) => {
    try {
      const limit = parseInt(req.query.limit) || 50;
      const history = await databaseClient.getBalanceHistory(limit);
      
      res.json({
        success: true,
        count: history.length,
        data: history
      });
    } catch (error) {
      handleError(res, error, 'Failed to get balance history');
    }
  });
  
  router.get('/v1/current-balance', async (req, res) => {
    try {
      const balance = await databaseClient.getCurrentBalance();
      
      res.json({
        success: true,
        data: {
          balance: parseFloat(balance),
          timestamp: new Date().toISOString()
        }
      });
    } catch (error) {
      handleError(res, error, 'Failed to get current balance');
    }
  });

  router.post('/v1/save-balance', async (req, res) => {
    try {
      const balance = await databaseClient.getCurrentBalance();
      const totalPnl = balance - 5000; // Starting balance is $5000
      const result = await databaseClient.saveBalanceSnapshot(balance, totalPnl);
      
      res.json({
        success: true,
        data: result
      });
    } catch (error) {
      handleError(res, error, 'Failed to save balance snapshot');
    }
  });

  /**
   * GET /v1/health
   * Health check endpoint
   */
  router.get('/v1/health', async (req, res) => {
    try {
      const isConnected = await databaseClient.testConnection();
      
      if (isConnected) {
        res.json({
          success: true,
          status: 'healthy',
          database: 'connected'
        });
      } else {
        res.status(503).json({
          success: false,
          status: 'unhealthy',
          database: 'disconnected'
        });
      }
    } catch (error) {
      res.status(503).json({
        success: false,
        status: 'unhealthy',
        database: 'error',
        error: error.message
      });
    }
  });

  router.get('/v1/prices', (req, res) => {
    try {
      const prices = priceService.getAllPrices();
      const connected = priceService.isConnected();
      
      res.json({
        success: true,
        connected,
        prices,
        timestamp: new Date().toISOString()
      });
    } catch (error) {
      handleError(res, error, 'Failed to get prices');
    }
  });
  
  return router;
}

export function createApp(databaseClient) {
  const app = express();
  
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));
  
  const allowedOrigins = process.env.ALLOWED_ORIGINS ? process.env.ALLOWED_ORIGINS.split(',') : ['http://localhost:5173', 'http://localhost:3000'];
  
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (allowedOrigins.includes(origin)) {
      res.header('Access-Control-Allow-Origin', origin);
    }
    res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    res.header('Access-Control-Allow-Headers', 'Origin, X-Requested-With, Content-Type, Accept, Authorization');
    res.header('Access-Control-Allow-Credentials', 'true');
    
    if (req.method === 'OPTIONS') {
      res.sendStatus(200);
    } else {
      next();
    }
  });
  
  app.use('/', createRoutes(databaseClient));
  
  app.use((error, req, res, next) => {
    logger.error('API Error:', error);
    res.status(500).json({
      success: false,
      error: 'Internal server error'
    });
  });
  
  app.use((req, res) => {
    res.status(404).json({
      success: false,
      error: 'Not found'
    });
  });
  
  return app;
}

