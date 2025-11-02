/**
 * PostgreSQL Database Client
 * Handles rolling window storage for prompts and trades with parameterized queries
 */

import pkg from 'pg';
const { Pool } = pkg;
import { logger } from '../utils/logger.js';
import { redactSecrets } from '../utils/redaction.js';

export class DatabaseClient {
  constructor(config) {
    this.config = config;
    this.mockMode = false;
    this.mockData = {
      prompts: [],
      trades: []
    };
    
    
    this.pool = new Pool({
      host: config.DB_HOST || 'localhost',
      port: parseInt(config.DB_PORT) || 5432,
      database: config.DB_NAME || 'trading_bot',
      user: config.DB_USER || 'postgres',
      password: String(config.DB_PASSWORD || ''),
      max: 20,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 2000,
    });
    
    this.pool.on('error', (err) => {
      logger.error('Unexpected error on idle client', err);
    });
  }

  /**
   * Test database connection
   * @returns {Promise<boolean>} True if connected
   */
  async testConnection() {
    try {
      const client = await this.pool.connect();
      await client.query('SELECT 1');
      client.release();
      return true;
    } catch (error) {
      return false;
    }
  }

  /**
   * Initialize database connection and run schema
   */
  async initialize() {
    try {
      // Test connection first
      const isConnected = await this.testConnection();
      if (!isConnected) {
        logger.warn('Database connection failed - running in mock mode');
        this.mockMode = true;
        return true;
      }
      
      const client = await this.pool.connect();
      logger.info('Database connection established');
      
      // Run schema if needed (in production, use proper migrations)
      // await this.runSchema();
      
      client.release();
      return true;
    } catch (error) {
      logger.warn('Database initialization failed - running in mock mode:', error.message);
      this.mockMode = true;
      return true;
    }
  }

  /**
   * Run database schema
   */
  async runSchema() {
    const fs = await import('fs');
    const path = await import('path');
    const { fileURLToPath } = await import('url');
    
    try {
      const __filename = fileURLToPath(import.meta.url);
      const __dirname = path.dirname(__filename);
      const schemaPath = path.join(__dirname, 'schema.sql');
      const schema = fs.readFileSync(schemaPath, 'utf8');
      
      const client = await this.pool.connect();
      await client.query(schema);
      client.release();
      
      logger.info('Database schema applied successfully');
    } catch (error) {
      logger.error('Failed to apply database schema:', error);
      throw error;
    }
  }

  /**
   * Log a prompt exchange
   * @param {Object} promptData - Prompt data
   * @returns {Promise<Object>} Inserted record
   */
  async logPrompt(promptData) {
    const { model, promptText, responseText, meta = {} } = promptData;
    
    try {
      if (this.mockMode) {
        // Mock implementation
        const record = {
          id: `mock-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
          created_at: new Date().toISOString(),
          model,
          prompt_text: redactSecrets(promptText),
          response_text: redactSecrets(responseText),
          meta: redactSecrets(meta)
        };
        
        this.mockData.prompts.unshift(record);
        // Keep only last 50
        if (this.mockData.prompts.length > 50) {
          this.mockData.prompts = this.mockData.prompts.slice(0, 50);
        }
        
        logger.info(`Prompt logged (mock): ${record.id}`);
        return { id: record.id, created_at: record.created_at };
      }
      
      // Redact secrets before storing
      const redactedPrompt = redactSecrets(promptText);
      const redactedResponse = redactSecrets(responseText);
      const redactedMeta = redactSecrets(meta);
      
      const query = `
        INSERT INTO prompts_log (model, prompt_text, response_text, meta)
        VALUES ($1, $2, $3, $4)
        RETURNING id, created_at
      `;
      
      const values = [model, redactedPrompt, redactedResponse, JSON.stringify(redactedMeta)];
      const result = await this.pool.query(query, values);
      
      logger.info(`Prompt logged: ${result.rows[0].id}`);
      return result.rows[0];
    } catch (error) {
      logger.error('Failed to log prompt:', error);
      throw error;
    }
  }

  /**
   * Log a new trade
   * @param {Object} tradeData - Trade data
   * @returns {Promise<Object>} Inserted record
   */
  async logTrade(tradeData) {
    const {
      symbol,
      side,
      leverage,
      qty,
      entryPrice,
      liquidationPrice,
      unrealizedPnl,
      rationale,
      totalFees,
      meta = {}
    } = tradeData;
    
    try {
      if (this.mockMode) {
        // Mock implementation
        const record = {
          id: `mock-trade-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
          symbol,
          side,
          leverage,
          qty,
          entry_price: entryPrice,
          liquidation_price: liquidationPrice,
          status: 'opened',
          pnl: unrealizedPnl || 0,
          rationale,
          total_fees: totalFees || 0,
          meta: redactSecrets(meta)
        };
        
        this.mockData.trades.unshift(record);
        // Keep only last 50
        if (this.mockData.trades.length > 50) {
          this.mockData.trades = this.mockData.trades.slice(0, 50);
        }
        
        logger.info(`Trade logged (mock): ${record.id} - ${symbol} ${side}`);
        return { id: record.id, created_at: record.created_at };
      }
      
      // Redact secrets from meta
      const redactedMeta = redactSecrets(meta);
      
      const query = `
        INSERT INTO trades_log (
          symbol, side, leverage, qty, entry_price, liquidation_price, 
          rationale, total_fees, meta, status, pnl
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'opened', $10)
        RETURNING id, created_at
      `;
      
      const values = [
        symbol,
        side,
        leverage,
        qty,
        entryPrice,
        liquidationPrice,
        rationale,
        totalFees || 0,
        JSON.stringify(redactedMeta),
        unrealizedPnl || 0
      ];
      
      const result = await this.pool.query(query, values);
      
      logger.info(`Trade logged: ${result.rows[0].id} - ${symbol} ${side}`);
      return result.rows[0];
    } catch (error) {
      logger.error('Failed to log trade:', error);
      throw error;
    }
  }

  /**
   * Update trade with comprehensive data
   * @param {string} tradeId - Trade ID
   * @param {Object} updateData - Update data
   * @returns {Promise<Object>} Updated record
   */
  async updateTradeComprehensive(tradeId, updateData) {
    const {
      status,
      qty,
      entryPrice,
      liquidationPrice,
      exitPrice,
      pnl,
      totalFees = 0,
      meta = {}
    } = updateData;
    
    try {
      // Redact secrets from meta
      const redactedMeta = redactSecrets(meta);
      
      const query = `
        UPDATE trades_log 
        SET status = $1,
            qty = $2,
            entry_price = $3,
            liquidation_price = $4,
            exit_price = $5,
            pnl = $6,
            total_fees = $7,
            closed_at = CASE WHEN $1 = 'closed' THEN now() ELSE closed_at END,
            meta = $8,
            updated_at = now()
        WHERE id = $9
        RETURNING id, updated_at
      `;
      
      const values = [
        status,
        qty,
        entryPrice,
        liquidationPrice,
        exitPrice,
        pnl,
        totalFees,
        JSON.stringify(redactedMeta),
        tradeId
      ];
      
      const result = await this.pool.query(query, values);
      
      if (result.rows.length === 0) {
        throw new Error(`Trade not found: ${tradeId}`);
      }
      
      logger.info(`Trade updated comprehensively: ${tradeId} - status: ${status}`);
      return result.rows[0];
      
    } catch (error) {
      logger.error('Failed to update trade comprehensively:', error);
      throw error;
    }
  }
  async updateTrade(tradeId, updateData) {
    const {
      status,
      exitPrice,
      pnl,
      totalFees = 0,
      meta = {}
    } = updateData;
    
    try {
      // Redact secrets from meta
      const redactedMeta = redactSecrets(meta);
      
      const query = `
        UPDATE trades_log 
        SET status = $1,
            exit_price = $2,
            pnl = $3,
            total_fees = $4,
            closed_at = CASE WHEN $1 = 'closed' THEN now() ELSE closed_at END,
            meta = $5,
            updated_at = now()
        WHERE id = $6
        RETURNING id, updated_at
      `;
      
      const values = [
        status,
        exitPrice,
        pnl,
        totalFees,
        JSON.stringify(redactedMeta),
        tradeId
      ];
      
      const result = await this.pool.query(query, values);
      
      if (result.rows.length === 0) {
        throw new Error(`Trade not found: ${tradeId}`);
      }
      
      logger.info(`Trade updated: ${tradeId} - status: ${status}`);
      
      // Save balance snapshot when a trade closes
      if (status === 'closed') {
        try {
          const currentBalance = await this.getCurrentBalance();
          const totalPnl = currentBalance - 5000; // Starting balance is $5000
          await this.saveBalanceSnapshot(currentBalance, totalPnl);
          logger.info(`💰 Balance snapshot saved after trade close: $${currentBalance.toFixed(2)} (PnL: $${totalPnl.toFixed(2)})`);
        } catch (balanceError) {
          logger.error('Failed to save balance snapshot after trade close:', balanceError);
          // Don't throw - trade update succeeded, balance snapshot is secondary
        }
      }
      
      return result.rows[0];
    } catch (error) {
      logger.error('Failed to update trade:', error);
      throw error;
    }
  }

  /**
   * Get last 50 prompts
   * @returns {Promise<Array>} Array of prompts
   */
  async getLast50Prompts() {
    try {
      if (this.mockMode) {
        return this.mockData.prompts.slice(0, 50);
      }
      
      const query = `
        SELECT id, created_at, model, prompt_text, response_text, meta
        FROM prompts_log
        ORDER BY created_at DESC
        LIMIT 50
      `;
      
      const result = await this.pool.query(query);
      return result.rows;
    } catch (error) {
      logger.error('Failed to get last 50 prompts:', error);
      throw error;
    }
  }

  /**
   * Get last 50 trades
   * @returns {Promise<Array>} Array of trades
   */
  async getLast50Trades() {
    try {
      if (this.mockMode) {
        return this.mockData.trades.slice(0, 50);
      }
      
      const query = `
        SELECT id, created_at, updated_at, symbol, side, leverage, qty,
               entry_price, stop_loss, take_profit, liquidation_price, status,
               pnl, rationale, meta, exit_price, total_fees, closed_at
        FROM trades_log
        ORDER BY created_at DESC
        LIMIT 50
      `;
      
      const result = await this.pool.query(query);
      return result.rows;
    } catch (error) {
      logger.error('Failed to get last 50 trades:', error);
      throw error;
    }
  }

  /**
   * Get last 50 trades for UI table
   * @returns {Promise<Array>} Array of trades with computed columns
   */
  async getLast50TradesTable() {
    try {
      if (this.mockMode) {
        // Transform mock data to match the view format
        return this.mockData.trades.slice(0, 50).map(trade => ({
          id: trade.id,
          side: trade.side.toUpperCase(),
          coin: trade.symbol,
          entry_price: trade.entry_price,
          exit_price: trade.exit_price || null,
          quantity: trade.qty,
          holding_time: trade.status === 'opened' ? 
            `Running for ${Math.floor((Date.now() - new Date(trade.created_at).getTime()) / 1000 / 60)} minutes` : 
            'Closed',
          notional_entry: trade.qty * trade.entry_price,
          notional_exit: trade.exit_price ? trade.qty * trade.exit_price : null,
          total_fees: trade.total_fees || 0,
          net_pnl: trade.pnl || null,
          created_at: trade.created_at,
          updated_at: trade.updated_at
        }));
      }
      
      const query = `
        SELECT * FROM last_50_trades_view
      `;
      
      const result = await this.pool.query(query);
      return result.rows;
    } catch (error) {
      logger.error('Failed to get last 50 trades table:', error);
      throw error;
    }
  }

  /**
   * Get trade by ID
   * @param {string} tradeId - Trade ID
   * @returns {Promise<Object|null>} Trade record or null
   */
  async getTradeById(tradeId) {
    try {
      const query = `
        SELECT * FROM trades_log WHERE id = $1
      `;
      
      const result = await this.pool.query(query, [tradeId]);
      return result.rows[0] || null;
    } catch (error) {
      logger.error('Failed to get trade by ID:', error);
      throw error;
    }
  }

  /**
   * Check if there's an existing open position for the same symbol, side, and leverage
   * @param {string} symbol - Trading symbol
   * @param {string} side - 'long' or 'short'
   * @param {number} leverage - Leverage used
   * @returns {Promise<Object|null>} Existing position or null
   */
  async getExistingOpenPosition(symbol, side, leverage) {
    try {
      if (this.mockMode) {
        // Mock implementation
        return this.mockData.trades.find(trade => 
          trade.symbol === symbol && 
          trade.side === side && 
          trade.leverage === leverage && 
          trade.status === 'opened'
        ) || null;
      }
      
      const query = `
        SELECT * FROM trades_log 
        WHERE symbol = $1 AND side = $2 AND leverage = $3 AND status = 'opened'
        ORDER BY created_at DESC 
        LIMIT 1
      `;
      
      const result = await this.pool.query(query, [symbol, side, leverage]);
      return result.rows[0] || null;
    } catch (error) {
      logger.error('Failed to get existing open position:', error);
      return null;
    }
  }

  /**
   * Get any existing open position for a symbol and side (regardless of leverage)
   * @param {string} symbol - Trading symbol
   * @param {string} side - 'long' or 'short'
   * @returns {Promise<Object|null>} Existing position or null
   */
  async getAnyOpenPosition(symbol, side) {
    try {
      if (this.mockMode) {
        // Mock implementation
        return this.mockData.trades.find(trade => 
          trade.symbol === symbol && 
          trade.side === side && 
          trade.status === 'opened'
        ) || null;
      }
      
      const query = `
        SELECT * FROM trades_log 
        WHERE symbol = $1 AND side = $2 AND status = 'opened'
        ORDER BY created_at DESC 
        LIMIT 1
      `;
      
      const result = await this.pool.query(query, [symbol, side]);
      return result.rows[0] || null;
    } catch (error) {
      logger.error('Failed to get any open position:', error);
      return null;
    }
  }

  /**
   * Get active TP/SL targets for all open positions
   * @returns {Promise<Array>} Array of active targets
   */
  async getActiveTPSLTargets() {
    try {
      if (this.mockMode) {
        // Mock implementation
        return this.mockData.trades.filter(trade => 
          trade.status === 'opened' && (trade.take_profit || trade.stop_loss)
        ).map(trade => ({
          symbol: trade.symbol,
          side: trade.side,
          take_profit: trade.take_profit,
          stop_loss: trade.stop_loss,
          trailing_stop: trade.trailing_stop,
          notes: trade.tpsl_notes,
          set_at: trade.tpsl_set_at
        }));
      }
      
      const query = `
        SELECT symbol, side, take_profit, stop_loss, trailing_stop, tpsl_notes, tpsl_set_at
        FROM trades_log 
        WHERE status = 'opened' 
        AND (take_profit IS NOT NULL OR stop_loss IS NOT NULL)
        ORDER BY tpsl_set_at DESC
      `;
      
      const result = await this.pool.query(query);
      return result.rows;
    } catch (error) {
      logger.error('Failed to get active TP/SL targets:', error);
      return [];
    }
  }

  /**
   * Update TP/SL targets for a position
   * @param {string} symbol - Trading symbol
   * @param {Object} targets - TP/SL targets
   * @returns {Promise<Object>} Updated record
   */
  async updateTPSLTargets(symbol, targets) {
    try {
      const { take_profit, stop_loss, trailing_stop, notes } = targets;
      
      if (this.mockMode) {
        // Mock implementation
        const trade = this.mockData.trades.find(t => t.symbol === symbol && t.status === 'opened');
        if (trade) {
          trade.take_profit = take_profit;
          trade.stop_loss = stop_loss;
          trade.trailing_stop = trailing_stop;
          trade.tpsl_notes = notes;
          trade.tpsl_set_at = new Date().toISOString();
          return trade;
        }
        return null;
      }
      
      const query = `
        UPDATE trades_log 
        SET take_profit = $1,
            stop_loss = $2,
            trailing_stop = $3,
            tpsl_notes = $4,
            tpsl_set_at = now(),
            updated_at = now()
        WHERE symbol = $5 AND status = 'opened'
        RETURNING *
      `;
      
      const values = [take_profit, stop_loss, trailing_stop, notes, symbol];
      const result = await this.pool.query(query, values);
      
      if (result.rows.length === 0) {
        throw new Error(`No open position found for ${symbol}`);
      }
      
      logger.info(`Updated TP/SL targets for ${symbol}: TP=${take_profit}, SL=${stop_loss}`);
      return result.rows[0];
    } catch (error) {
      logger.error('Failed to update TP/SL targets:', error);
      throw error;
    }
  }

  /**
   * Clear TP/SL targets for a position
   * @param {string} symbol - Trading symbol
   * @returns {Promise<Object>} Updated record
   */
  async clearTPSLTargets(symbol) {
    try {
      if (this.mockMode) {
        // Mock implementation
        const trade = this.mockData.trades.find(t => t.symbol === symbol && t.status === 'opened');
        if (trade) {
          trade.take_profit = null;
          trade.stop_loss = null;
          trade.trailing_stop = null;
          trade.tpsl_notes = null;
          trade.tpsl_set_at = null;
          return trade;
        }
        return null;
      }
      
      const query = `
        UPDATE trades_log 
        SET take_profit = NULL,
            stop_loss = NULL,
            trailing_stop = NULL,
            tpsl_notes = NULL,
            tpsl_set_at = NULL,
            updated_at = now()
        WHERE symbol = $1 AND status = 'opened'
        RETURNING *
      `;
      
      const result = await this.pool.query(query, [symbol]);
      
      if (result.rows.length === 0) {
        throw new Error(`No open position found for ${symbol}`);
      }
      
      logger.info(`Cleared TP/SL targets for ${symbol}`);
      return result.rows[0];
    } catch (error) {
      logger.error('Failed to clear TP/SL targets:', error);
      throw error;
    }
  }

  /**
   * Update existing position with live data from AsterDEX
   * @param {string} existingId - ID of existing position
   * @param {Object} livePositionData - Live position data from AsterDEX
   * @param {Object} additionalData - Additional data (fees, meta, etc.)
   * @returns {Promise<Object>} Updated record
   */
  async updatePositionWithLiveData(existingId, livePositionData, additionalData = {}) {
    const {
      qty: liveQty,
      entryPrice: liveEntryPrice,
      liquidationPrice: liveLiquidationPrice,
      unrealizedPnl: liveUnrealizedPnl,
      totalFees: additionalFees = 0,
      meta: newMeta = {}
    } = additionalData;
    
    try {
      if (this.mockMode) {
        // Mock implementation
        const existingTrade = this.mockData.trades.find(t => t.id === existingId);
        if (!existingTrade) {
          throw new Error(`Trade ${existingId} not found`);
        }
        
        // Use live data from AsterDEX instead of calculating weighted averages
        existingTrade.qty = liveQty || livePositionData.size;
        existingTrade.entry_price = liveEntryPrice || livePositionData.entryPrice;
        existingTrade.liquidation_price = liveLiquidationPrice || livePositionData.liquidationPrice;
        existingTrade.pnl = liveUnrealizedPnl || livePositionData.unrealizedPnl || 0;
        existingTrade.total_fees = (parseFloat(existingTrade.total_fees) || 0) + (additionalFees || 0);
        existingTrade.updated_at = new Date().toISOString();
        
        // Preserve history in meta
        const existingMeta = existingTrade.meta || {};
        const mergeHistory = existingMeta.merge_history || [];
        mergeHistory.push({
          timestamp: new Date().toISOString(),
          live_qty: liveQty || livePositionData.size,
          live_entry_price: liveEntryPrice || livePositionData.entryPrice,
          live_liquidation_price: liveLiquidationPrice || livePositionData.liquidationPrice,
          source: 'asterdex_live_data'
        });
        existingTrade.meta = { ...existingMeta, merge_history: mergeHistory, ...newMeta };
        
        logger.info(`Position updated with live data: ${existingId} - Qty: ${existingTrade.qty}, Entry price: ${existingTrade.entry_price}`);
        return existingTrade;
      }
      
      // Real database implementation - use live data from AsterDEX
      const query = `
        UPDATE trades_log 
        SET qty = $1,
            entry_price = $2,
            liquidation_price = $3,
            pnl = $4,
            total_fees = total_fees + $5,
            meta = jsonb_set(
              COALESCE(meta, '{}'::jsonb), 
              '{merge_history}', 
              COALESCE(meta->'merge_history', '[]'::jsonb) || 
              jsonb_build_array(jsonb_build_object(
                'timestamp', now(),
                'live_qty', $1,
                'live_entry_price', $2,
                'live_liquidation_price', $3,
                'source', 'asterdex_live_data'
              ))
            ),
            updated_at = now()
        WHERE id = $6
        RETURNING *
      `;
      
      const values = [
        liveQty || livePositionData.size,
        liveEntryPrice || livePositionData.entryPrice,
        liveLiquidationPrice || livePositionData.liquidationPrice,
        liveUnrealizedPnl || livePositionData.unrealizedPnl || 0,
        additionalFees || 0,
        existingId
      ];
      
      const result = await this.pool.query(query, values);
      
      logger.info(`Position updated with live data: ${existingId} - Qty: ${result.rows[0].qty}, Entry price: ${result.rows[0].entry_price}`);
      return result.rows[0];
    } catch (error) {
      logger.error('Failed to update position with live data:', error);
      throw error;
    }
  }

  /**
   * Merge a new trade into an existing open position (DEPRECATED - use updatePositionWithLiveData instead)
   * @param {string} existingId - ID of existing position
   * @param {Object} newTradeData - New trade data to merge
   * @returns {Promise<Object>} Updated record
   */
  async mergeIntoExistingPosition(existingId, newTradeData) {
    const {
      qty: addedQty,
      entryPrice: newEntryPrice,
      liquidationPrice: newLiquidationPrice,
      unrealizedPnl: newUnrealizedPnl,
      totalFees: additionalFees,
      meta: newMeta = {}
    } = newTradeData;
    
    try {
      if (this.mockMode) {
        // Mock implementation
        const existingTrade = this.mockData.trades.find(t => t.id === existingId);
        if (!existingTrade) {
          throw new Error(`Trade ${existingId} not found`);
        }
        
        // Calculate weighted average entry price
        const oldQty = parseFloat(existingTrade.qty);
        const oldEntryPrice = parseFloat(existingTrade.entry_price);
        const weightedEntryPrice = (oldQty * oldEntryPrice + addedQty * newEntryPrice) / (oldQty + addedQty);
        
        // Update existing trade
        existingTrade.qty = oldQty + addedQty;
        existingTrade.entry_price = weightedEntryPrice;
        existingTrade.liquidation_price = newLiquidationPrice;
        existingTrade.pnl = newUnrealizedPnl || 0;
        existingTrade.total_fees = (parseFloat(existingTrade.total_fees) || 0) + (additionalFees || 0);
        existingTrade.updated_at = new Date().toISOString();
        
        // Preserve history in meta
        const existingMeta = existingTrade.meta || {};
        const mergeHistory = existingMeta.merge_history || [];
        mergeHistory.push({
          timestamp: new Date().toISOString(),
          added_qty: addedQty,
          added_entry_price: newEntryPrice,
          weighted_entry_price: weightedEntryPrice
        });
        existingTrade.meta = { ...existingMeta, merge_history: mergeHistory };
        
        logger.info(`Trade merged: ${existingId} - New qty: ${existingTrade.qty}, New entry price: ${weightedEntryPrice}`);
        return existingTrade;
      }
      
      // Real database implementation
      const query = `
        UPDATE trades_log 
        SET qty = qty + $1,
            entry_price = (qty * entry_price + $1 * $2) / (qty + $1),
            liquidation_price = $3,
            pnl = $4,
            total_fees = total_fees + $5,
            meta = jsonb_set(
              COALESCE(meta, '{}'::jsonb), 
              '{merge_history}', 
              COALESCE(meta->'merge_history', '[]'::jsonb) || 
              jsonb_build_array(jsonb_build_object(
                'timestamp', now(),
                'added_qty', $1,
                'added_entry_price', $2,
                'weighted_entry_price', (qty * entry_price + $1 * $2) / (qty + $1)
              ))
            ),
            updated_at = now()
        WHERE id = $6
        RETURNING *
      `;
      
      const values = [
        addedQty,
        newEntryPrice,
        newLiquidationPrice,
        newUnrealizedPnl || 0,
        additionalFees || 0,
        existingId
      ];
      
      const result = await this.pool.query(query, values);
      
      logger.info(`Trade merged: ${existingId} - New qty: ${result.rows[0].qty}, New entry price: ${result.rows[0].entry_price}`);
      return result.rows[0];
    } catch (error) {
      logger.error('Failed to merge into existing position:', error);
      throw error;
    }
  }

  /**
   * Reconcile live position with database state
   * @param {string} symbol - Trading symbol
   * @param {string} side - 'long' or 'short'
   * @param {number} leverage - Leverage used
   * @param {Object} livePosition - Live position data from asterdex-client
   * @returns {Promise<Object>} Reconciliation result
   */
  async reconcilePosition(symbol, side, leverage, livePosition) {
    try {
      logger.info(`Reconciling position: ${symbol} ${side} ${leverage}x`);
      
      // Get any existing open position from database (regardless of leverage)
      const existingPosition = await this.getAnyOpenPosition(symbol, side);
      
      const hasLivePosition = livePosition && livePosition.hasPosition;
      const hasDbPosition = !!existingPosition;
      
      logger.info(`Reconciliation state: Live=${hasLivePosition}, DB=${hasDbPosition}`);
      
      // Case 1: Live shows NO position, DB has OPENED row → Close DB row
      if (!hasLivePosition && hasDbPosition) {
        logger.warn(`MISMATCH: No live position for ${symbol} ${side} ${leverage}x, but DB has open position. Closing DB position.`);
        
        await this.updateTrade(existingPosition.id, {
          status: 'closed',
          exitPrice: null, // Don't fill if unknown
          pnl: null, // Don't fill if unknown
          meta: {
            ...existingPosition.meta,
            reconciliation_close: true,
            reconciliation_reason: 'Live position not found, closing DB position'
          }
        });
        
        return {
          reconciled: true,
          action: 'closed_db_position',
          reason: 'Live position not found',
          position: null
        };
      }
      
      // Case 2: Live shows position, DB has NO OPENED row → Create/merge DB row
      if (hasLivePosition && !hasDbPosition) {
        logger.warn(`MISMATCH: Live position exists for ${symbol} ${side} ${leverage}x, but DB has no open position. Creating DB position.`);
        
        // Parse quantity to remove symbol suffix (e.g., "0.24 BTC" -> 0.24)
        const parsedQty = parseFloat(livePosition.size.toString().replace(/[A-Za-z]/g, '').trim());
        
        const newPosition = await this.logTrade({
          symbol: symbol,
          side: side,
          leverage: leverage,
          qty: parsedQty,
          entryPrice: livePosition.entryPrice,
          liquidationPrice: livePosition.liquidationPrice,
          unrealizedPnl: livePosition.unrealizedPnl || 0,
          rationale: 'Reconciled from live position',
          totalFees: 0, // Unknown fees for existing position
          meta: {
            reconciliation_create: true,
            reconciliation_reason: 'Live position found, creating DB position',
            skip_merge: true // Flag to prevent double merging
          }
        });
        
        return {
          reconciled: true,
          action: 'created_db_position',
          reason: 'Live position found',
          position: newPosition
        };
      }
      
      // Case 3: Both have positions → Ensure DB matches live snapshot
      if (hasLivePosition && hasDbPosition) {
        const needsUpdate = 
          existingPosition.qty !== livePosition.size ||
          existingPosition.entry_price !== livePosition.entryPrice ||
          existingPosition.liquidation_price !== livePosition.liquidationPrice;
        
        if (needsUpdate) {
          logger.warn(`MISMATCH: Live and DB positions differ for ${symbol} ${side} ${leverage}x. Updating DB to match live.`);
          
          // Update position data directly using raw SQL to avoid status field issues
          const updateQuery = `
            UPDATE trades_log 
            SET qty = $1,
                entry_price = $2,
                liquidation_price = $3,
                pnl = $4,
                meta = $5,
                updated_at = now()
            WHERE id = $6
            RETURNING *
          `;
          
          // Parse quantity to remove symbol suffix (e.g., "0.24 BTC" -> 0.24)
          const parsedQty = parseFloat(livePosition.size.toString().replace(/[A-Za-z]/g, '').trim());
          
          const updateValues = [
            parsedQty,
            livePosition.entryPrice,
            livePosition.liquidationPrice,
            livePosition.unrealizedPnl || 0,
            JSON.stringify({
              ...existingPosition.meta,
              reconciliation_update: true,
              reconciliation_reason: 'Updated DB to match live position',
              previous_qty: existingPosition.qty,
              previous_entry_price: existingPosition.entry_price,
              previous_liquidation_price: existingPosition.liquidation_price
            }),
            existingPosition.id
          ];
          
          await this.pool.query(updateQuery, updateValues);
          
          return {
            reconciled: true,
            action: 'updated_db_position',
            reason: 'Updated DB to match live',
            position: { ...existingPosition, qty: livePosition.size, entry_price: livePosition.entryPrice }
          };
        }
        
        return {
          reconciled: true,
          action: 'no_change_needed',
          reason: 'DB and live positions match',
          position: existingPosition
        };
      }
      
      // Case 4: Neither has position → No action needed
      return {
        reconciled: true,
        action: 'no_position',
        reason: 'No position exists',
        position: null
      };
      
    } catch (error) {
      logger.error('Failed to reconcile position:', error);
      return {
        reconciled: false,
        action: 'error',
        reason: error.message,
        position: null
      };
    }
  }

  /**
   * Get database statistics
   * @returns {Promise<Object>} Database stats
   */
  async getStats() {
    try {
      const queries = [
        'SELECT COUNT(*) as count FROM prompts_log',
        'SELECT COUNT(*) as count FROM trades_log',
        'SELECT COUNT(*) as count FROM trades_log WHERE status = \'opened\'',
        'SELECT COUNT(*) as count FROM trades_log WHERE status = \'closed\''
      ];
      
      const results = await Promise.all(
        queries.map(query => this.pool.query(query))
      );
      
      return {
        totalPrompts: parseInt(results[0].rows[0].count),
        totalTrades: parseInt(results[1].rows[0].count),
        openTrades: parseInt(results[2].rows[0].count),
        closedTrades: parseInt(results[3].rows[0].count)
      };
    } catch (error) {
      logger.error('Failed to get database stats:', error);
      throw error;
    }
  }

  /**
   * Save balance snapshot to history
   * @param {number} balance - Current balance
   * @param {number} totalPnl - Total PnL
   * @returns {Promise<Object>} Inserted record
   */
  async saveBalanceSnapshot(balance, totalPnl = 0) {
    try {
      if (this.mockMode) {
        return { id: 'mock-balance', created_at: new Date().toISOString() };
      }

      const query = `
        INSERT INTO balance_history (balance, total_pnl)
        VALUES ($1, $2)
        RETURNING id, created_at
      `;
      
      const result = await this.pool.query(query, [balance, totalPnl]);
      logger.info(`Balance snapshot saved: $${balance}`);
      return result.rows[0];
    } catch (error) {
      logger.error('Failed to save balance snapshot:', error);
      throw error;
    }
  }

  /**
   * Get balance history
   * @param {number} limit - Number of records to fetch
   * @returns {Promise<Array>} Balance history
   */
  async getBalanceHistory(limit = 50) {
    try {
      if (this.mockMode) {
        // Generate mock data starting from $5000
        const mockHistory = [];
        let balance = 5000;
        for (let i = limit - 1; i >= 0; i--) {
          mockHistory.push({
            id: `mock-balance-${i}`,
            created_at: new Date(Date.now() - i * 3600000).toISOString(), // hourly
            balance: balance,
            total_pnl: balance - 5000
          });
          balance += (Math.random() - 0.4) * 100; // Random walk
        }
        return mockHistory;
      }

      const query = `
        SELECT id, created_at, balance, total_pnl
        FROM balance_history
        ORDER BY created_at DESC
        LIMIT $1
      `;
      
      const result = await this.pool.query(query, [limit]);
      return result.rows.reverse(); // Return chronologically
    } catch (error) {
      logger.error('Failed to get balance history:', error);
      throw error;
    }
  }

  /**
   * Get current balance (calculated from history + recent PnL)
   * @returns {Promise<number>} Current balance
   */
  async getCurrentBalance() {
    try {
      if (this.mockMode) {
        return 5000;
      }

      const result = await this.pool.query('SELECT get_current_balance() as balance');
      return parseFloat(result.rows[0].balance);
    } catch (error) {
      logger.error('Failed to get current balance:', error);
      throw error;
    }
  }

  /**
   * Test database connection
   * @returns {Promise<boolean>} Connection status
   */
  async testConnection() {
    try {
      const result = await this.pool.query('SELECT 1');
      return result.rows.length > 0;
    } catch (error) {
      logger.error('Database connection test failed:', error);
      return false;
    }
  }

  /**
   * Close database connection
   */
  async close() {
    try {
      await this.pool.end();
      logger.info('Database connection closed');
    } catch (error) {
      logger.error('Error closing database connection:', error);
    }
  }
}