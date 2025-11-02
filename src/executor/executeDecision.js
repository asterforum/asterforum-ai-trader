/**
 * Decision Executor
 * Executes trading decisions with position exclusivity enforcement and OCO management
 */

import { logger } from '../utils/logger.js';
import { PreTradeValidator } from '../validator/preTradeValidator.js';
import { getRiskTier, getRiskBasedAllocation } from '../config/riskTiers.js';
import { DatabaseClient } from '../database/client.js';

export class DecisionExecutor {
  constructor(config, asterdexClient, databaseClient = null, tradingLoop = null) {
    this.config = config;
    this.asterdexClient = asterdexClient;
    this.databaseClient = databaseClient;
    this.tradingLoop = tradingLoop; // Reference to trading loop for patience tracking
    this.validator = new PreTradeValidator(config, asterdexClient);
    this.positionCache = new Map(); // Cache for position data
    this.lastCacheUpdate = 0;
    this.cacheTimeout = 5000; // 5 seconds
  }

  /**
   * Execute trading decision
   * @param {Object} decision - Decision object with actions
   * @returns {Promise<Object>} Execution result
   */
  async executeDecision(decision) {
    try {
      logger.info(`Executing decision: ${decision.type} with ${decision.actions?.length || 0} actions`);
      
      if (!decision.actions || decision.actions.length === 0) {
        logger.info('No actions to execute');
        return {
          success: true,
          executed: 0,
          results: []
        };
      }
      
      const results = [];
      let executed = 0;
      
      for (const action of decision.actions) {
        try {
          const result = await this.executeAction(action);
          results.push(result);
          if (result.success) {
            executed++;
          }
        } catch (error) {
          logger.error(`Error executing action ${action.type}:`, error);
          results.push({
            action: action.type,
            success: false,
            error: error.message
          });
        }
      }
      
      logger.info(`Executed ${executed}/${decision.actions.length} actions successfully`);
      
      return {
        success: executed > 0,
        executed: executed,
        total: decision.actions.length,
        results: results
      };
    } catch (error) {
      logger.error('Error executing decision:', error);
      return {
        success: false,
        executed: 0,
        error: error.message,
        results: []
      };
    }
  }

  /**
   * Execute a single action
   * @param {Object} action - Action to execute
   * @returns {Promise<Object>} Action execution result
   */
  async executeAction(action) {
    try {
      logger.info(`Executing action: ${action.type}`, action);
      
      switch (action.type) {
        case 'tool_call':
          return await this.executeToolCall(action);
        case 'place_order':
          return await this.executePlaceOrder(action);
        case 'close_position':
          return await this.executeClosePosition(action);
        case 'modify_orders':
          return await this.executeModifyOrders(action);
        case 'log_note':
          return await this.executeLogNote(action);
        case 'set_risk':
          return await this.executeSetRisk(action);
        case 'get_positions':
          return await this.executeGetPositions(action);
        default:
          logger.warn(`Unknown action type: ${action.type}`);
          return {
            action: action.type,
            success: false,
            error: `Unknown action type: ${action.type}`
          };
      }
    } catch (error) {
      logger.error(`Error executing action ${action.type}:`, error);
      return {
        action: action.type,
        success: false,
        error: error.message
      };
    }
  }

  /**
   * Execute tool call action
   * @param {Object} action - Tool call action
   * @returns {Promise<Object>} Execution result
   */
  async executeToolCall(action) {
    const { tool, arguments: args } = action;
    
    switch (tool) {
      case 'place_order':
        return await this.executePlaceOrder({ ...action, ...args });
      case 'close_position':
        return await this.executeClosePosition({ ...action, ...args });
      case 'update_tpsl':
        return await this.executeUpdateTPSL({ ...action, ...args });
      case 'modify_orders':
        return await this.executeModifyOrders({ ...action, ...args });
      case 'log_note':
        return await this.executeLogNote({ ...action, ...args });
      case 'set_risk':
        return await this.executeSetRisk({ ...action, ...args });
      case 'get_positions':
        return await this.executeGetPositions({ ...action, ...args });
      default:
        return {
          action: 'tool_call',
          tool: tool,
          success: false,
          error: `Unknown tool: ${tool}`
        };
    }
  }

  /**
   * Execute place order action
   * @param {Object} action - Place order action
   * @returns {Promise<Object>} Execution result
   */
  async executePlaceOrder(action) {
    try {
      const { symbol, side, qty, leverage, entry } = action;
      
      logger.info(`Executing place order for ${symbol} ${side}`);
      
      // Calculate quantity based on allocation percentage (like examples)
      const accountInfo = await this.asterdexClient.getAccountInfo();
      const availableBalance = accountInfo.availableBalance;
      const allocationPercentage = getRiskBasedAllocation(symbol) * 100; // Convert to percentage
      const allocationAmount = (availableBalance * allocationPercentage) / 100;
      
      // Get current price for the symbol
      const ticker = await this.asterdexClient.getTicker(symbol);
      const currentPrice = parseFloat(ticker.lastPrice);
      
      // Calculate quantity based on allocation amount and leverage
      const calculatedQty = (allocationAmount * leverage) / currentPrice;
      
      logger.info(`Allocation calculation for ${symbol}:`);
      logger.info(`  Available Balance: ${availableBalance.toFixed(2)} USDT`);
      logger.info(`  Allocation Percentage: ${allocationPercentage}%`);
      logger.info(`  Allocation Amount: ${allocationAmount.toFixed(2)} USDT`);
      logger.info(`  Current Price: ${currentPrice} USDT`);
      logger.info(`  Leverage: ${leverage}x`);
      logger.info(`  Calculated Quantity: ${calculatedQty.toFixed(6)} ${symbol.replace('USDT', '')}`);
      
      // Create simple order params (like examples) - NO COMPLEX VALIDATION
      const orderParams = {
        symbol: symbol,
        side: side,
        qty: calculatedQty, // Use calculated quantity instead of AI quantity
        leverage: leverage,
        entry: entry
      };
      
      logger.info(`Placing ${side} order for ${calculatedQty.toFixed(6)} ${symbol} with ${leverage}x leverage`);
      
      // Place order directly (like examples)
      const order = await this.asterdexClient.placeOrder(orderParams);
      
      logger.info(`✅ Order placed successfully: ${order.id}`);
      
      // RECONCILIATION STEP: Sync live position with database before proceeding
      const dbSymbol = this.convertSymbolForDatabase(symbol);
      
      // Wait 3 seconds for the order to settle and database to be updated
      await this.sleep(3000);
      
      const livePosition = await this.asterdexClient.client.checkTrade(symbol);
      
      logger.info(`Reconciling position before merge: ${symbol} ${side} ${leverage}x`);
      const reconciliation = await this.databaseClient.reconcilePosition(dbSymbol, side, leverage, livePosition);
      
      if (!reconciliation.reconciled) {
        logger.error(`Reconciliation failed for ${symbol}: ${reconciliation.reason}`);
        // Continue anyway, but log the issue
      } else {
        logger.info(`Reconciliation completed: ${reconciliation.action} - ${reconciliation.reason}`);
      }
      
      // Check if there's an existing open position to merge into (after reconciliation)
      const existingPosition = await this.databaseClient.getExistingOpenPosition(dbSymbol, side, leverage);
      
      if (existingPosition) {
        // Check if this position was just created by reconciliation (to prevent double merging)
        if (existingPosition.meta && existingPosition.meta.skip_merge) {
          logger.info(`Position ${existingPosition.id} was just created by reconciliation, skipping merge to prevent quantity doubling`);
          
          // Update the position with the new order details instead of merging
          await this.databaseClient.updateTradeComprehensive(existingPosition.id, {
            status: 'opened',
            qty: order.executedQty,
            entryPrice: order.entry_price,
            liquidationPrice: order.liquidation_price,
            exitPrice: null,
            pnl: order.unrealized_pnl || 0,
            totalFees: (order.executedQty * order.entry_price) * 0.0004,
            meta: {
              ...existingPosition.meta,
              skip_merge: false, // Clear the flag
              orderId: order.id,
              timestamp: order.timestamp,
              action: 'place_order'
            }
          });
          
          logger.info(`✅ Updated position ${existingPosition.id} with order details`);
        } else {
          // Update existing position with live data from AsterDEX
          logger.info(`Updating ${symbol} ${side} ${leverage}x position with live AsterDEX data for trade ${existingPosition.id}`);
        
          // Calculate opening fee (0.04% of qty * entry_price)
          const openingFee = (order.executedQty * order.entry_price) * 0.0004;
          
          // Use live position data from AsterDEX instead of calculated weighted averages
          await this.databaseClient.updatePositionWithLiveData(existingPosition.id, livePosition, {
            totalFees: openingFee,
            meta: {
              orderId: order.id,
              timestamp: order.timestamp,
              action: 'place_order',
              source: 'asterdex_live_data'
            }
          });
          
          logger.info(`✅ Position updated with live AsterDEX data successfully`);
        }
      } else {
        // Create new position
        logger.info(`Creating new ${symbol} ${side} ${leverage}x position`);
        
        // Calculate opening fee (0.04% of qty * entry_price)
        const openingFee = (order.executedQty * order.entry_price) * 0.0004;
        
        await this.logTradeToDatabase({
          symbol: dbSymbol,
          side: side,
          qty: order.executedQty,
          leverage: leverage,
          entryPrice: order.entry_price,
          liquidationPrice: order.liquidation_price,
          unrealizedPnl: order.unrealized_pnl || 0,
          totalFees: openingFee,
          orderId: order.id,
          status: 'filled',
          timestamp: order.timestamp,
          action: 'place_order'
        });
      }
      
      // Update trade action tracking
      if (this.tradingLoop) {
        this.tradingLoop.updateLastTradeActionTime('open', symbol);
      }
      
      return {
        action: 'place_order',
        success: true,
        symbol: symbol,
        side: side,
        orderId: order.id,
        qty: order.executedQty,
        leverage: leverage,
        timestamp: order.timestamp
      };
    } catch (error) {
      logger.error(`Failed to place order for ${action.symbol}:`, error);
      return {
        action: 'place_order',
        success: false,
        symbol: action.symbol,
        side: action.side,
        error: error.message
      };
    }
  }

  /**
      logger.info(`  Available Balance: ${availableBalance.toFixed(2)} USDT`);
      logger.info(`  Allocation Percentage: ${allocation_percentage}%`);
      logger.info(`  Allocation Amount: ${allocationAmount.toFixed(2)} USDT`);
      logger.info(`  Current Price: ${currentPrice} USDT`);
      logger.info(`  Leverage: ${leverage}x`);
      logger.info(`  Calculated Quantity: ${qty.toFixed(6)} ${symbol.replace('USDT', '')}`);
      
      // Create action with calculated qty
      const actionWithQty = { ...action, qty };
      
      // Step 2: Pre-trade validation
      const validation = await this.validator.validatePlaceOrder(actionWithQty);
      if (!validation.isValid) {
        logger.warn(`Place order validation failed for ${symbol}: ${validation.reason}`);
        return {
          action: 'place_order',
          success: false,
          symbol: symbol,
          side: side,
          error: validation.reason,
          details: validation.details || validation.error,
          skipped: true
        };
      }
      
      // Step 3: Handle position exclusivity if needed
      if (validation.action === 'close_first') {
        logger.info(`Closing existing position before opening ${side} position for ${symbol}`);
        const flipResult = await this.ensureOneSideOnly(symbol, side);
        
        // If flip was required, add flip information to result
        if (flipResult.action === 'flip') {
          logger.info(`Position flip completed: ${flipResult.reason}`);
        }
      }
      
      // Step 4: Use the calculated action with qty
      let finalAction = actionWithQty;
      
      // Step 5: Try to adjust order for safety if validation passed but with warnings
      if (validation.safetyMargin && validation.safetyMargin < 5) {
        logger.info(`Low safety margin (${validation.safetyMargin.toFixed(2)}%), attempting to adjust order parameters`);
        const adjustedAction = this.asterdexClient.adjustOrderForSafety(finalAction);
        if (adjustedAction) {
          finalAction = adjustedAction;
          logger.info(`Order parameters adjusted for safety`);
        } else {
          logger.warn(`Could not adjust order for safety, proceeding with current parameters`);
        }
      }
      
      // Step 6: Place order
      const order = await this.asterdexClient.placeOrder(finalAction);
      
      logger.info(`Order placed successfully: ${order.id}`);
      
      // Log trade to database
      await this.logTradeToDatabase({
        symbol: symbol,
        side: side,
        leverage: finalAction.leverage,
        qty: finalAction.qty,
        entryPrice: finalAction.entry === 'market' ? await this.getCurrentPrice(symbol) : finalAction.limit_price,
        stopLoss: finalAction.stop_loss,
        takeProfit: finalAction.take_profit,
        liquidationPrice: validation.liquidationPrice,
        rationale: finalAction.rationale || `AI decision: ${side} ${symbol}`,
        meta: {
          orderId: order.id,
          allocationPercentage: allocation_percentage,
          allocationAmount: allocationAmount,
          availableBalance: availableBalance,
          currentPrice: currentPrice,
          riskTier: validation.riskTier,
          allocationUsed: validation.allocationUsed,
          safetyMargin: validation.safetyMargin
        }
      });
      
      return {
        action: 'place_order',
        success: true,
        orderId: order.id,
        symbol: symbol,
        side: side,
        qty: finalAction.qty,
        leverage: finalAction.leverage,
        allocationPercentage: allocation_percentage,
        allocationAmount: allocationAmount,
        availableBalance: availableBalance,
        currentPrice: currentPrice,
        liquidationPrice: validation.liquidationPrice,
        safetyMargin: validation.safetyMargin,
        riskTier: validation.riskTier,
        allocationUsed: validation.allocationUsed,
        originalQty: action.qty,
        qtyAdjusted: finalAction.qty !== action.qty
      };
    } catch (error) {
      logger.error('Error placing order:', error);
      return {
        action: 'place_order',
        success: false,
        symbol: action.symbol,
        side: action.side,
        error: error.message
      };
    }
  }

  /**
   * Execute update TP/SL action
   * @param {Object} action - Update TP/SL action
   * @returns {Promise<Object>} Execution result
   */
  async executeUpdateTPSL(action) {
    try {
      const { symbol, take_profit, stop_loss, trailing_stop, notes } = action;
      
      if (!symbol) {
        throw new Error('Symbol is required for update TP/SL');
      }
      
      const dbSymbol = this.convertSymbolForDatabase(symbol);
      
      // Check if position exists
      const existingPosition = await this.databaseClient.getAnyOpenPosition(dbSymbol, 'long') || 
                              await this.databaseClient.getAnyOpenPosition(dbSymbol, 'short');
      
      if (!existingPosition) {
        return {
          action: 'update_tpsl',
          success: false,
          symbol: symbol,
          error: `No open position found for ${symbol}`,
          skipped: true
        };
      }
      
      // Update TP/SL targets
      const updatedPosition = await this.databaseClient.updateTPSLTargets(dbSymbol, {
        take_profit,
        stop_loss,
        trailing_stop,
        notes
      });
      
      logger.info(`✅ Updated TP/SL targets for ${symbol}: TP=${take_profit}, SL=${stop_loss}`);
      
      return {
        action: 'update_tpsl',
        success: true,
        symbol: symbol,
        take_profit: take_profit,
        stop_loss: stop_loss,
        trailing_stop: trailing_stop,
        notes: notes
      };
      
    } catch (error) {
      logger.error(`Failed to update TP/SL for ${action.symbol}:`, error);
      return {
        action: 'update_tpsl',
        success: false,
        symbol: action.symbol,
        error: error.message,
        skipped: true
      };
    }
  }

  /**
   * Execute close position action
   * @param {Object} action - Close position action
   * @returns {Promise<Object>} Execution result
   */
  async executeClosePosition(action) {
    try {
      const { symbol, reason, autoClose } = action;
      
      if (!symbol) {
        throw new Error('Symbol is required for close position');
      }
      
      const dbSymbol = this.convertSymbolForDatabase(symbol);
      
      // Check if position has active TP/SL targets - if so, only allow automatic TP/SL execution
      // UNLESS this is an autoClose from the monitoring system
      if (!autoClose) {
        const activeTargets = await this.databaseClient.getActiveTPSLTargets();
        const hasActiveTargets = activeTargets.some(target => target.symbol === dbSymbol);
        
        if (hasActiveTargets) {
          logger.warn(`⚠️  Attempted to close ${symbol} but active TP/SL targets exist. Waiting for TP/SL to be hit automatically.`);
          return {
            action: 'close_position',
            success: false,
            symbol: symbol,
            error: 'Cannot close position with active TP/SL targets. System will automatically close when TP/SL are hit.',
            skipped: true,
            validation_failed: true,
            reason: 'Active TP/SL targets exist - automatic execution only'
          };
        }
      }
      
      // Validate close position
      const validation = await this.validator.validateClosePosition(action);
      if (!validation.isValid) {
        logger.warn(`Close position validation failed for ${symbol}: ${validation.reason}`);
        return {
          action: 'close_position',
          success: false,
          symbol: symbol,
          error: validation.reason,
          details: validation.details,
          skipped: true
        };
      }
      
      // RECONCILIATION STEP: Sync live position with database before closing
      
      // First, get the current live position to determine side and leverage
      const livePositionBeforeClose = await this.asterdexClient.client.checkTrade(symbol);
      
      if (!livePositionBeforeClose.hasPosition) {
        logger.warn(`No live position found for ${symbol} before close attempt. Checking database for orphaned positions.`);
        
        // Try to find any open position in database for this symbol
        const orphanedPosition = await this.getCurrentTradeFromDatabase(symbol);
        if (orphanedPosition) {
          logger.warn(`Found orphaned DB position for ${symbol}. Closing it.`);
          await this.databaseClient.updateTrade(orphanedPosition.id, {
            status: 'closed',
            exitPrice: null,
            pnl: null,
            meta: {
              ...orphanedPosition.meta,
              reconciliation_close: true,
              reconciliation_reason: 'No live position found, closing orphaned DB position'
            }
          });
        }
        
        return {
          action: 'close_position',
          success: true,
          symbol: symbol,
          reason: 'No live position found - already closed or never existed',
          reconciled: true
        };
      }
      
      // Determine side and leverage from live position
      const side = livePositionBeforeClose.side.toLowerCase() === 'buy' ? 'long' : 'short';
      // Parse leverage to remove 'x' suffix if present (e.g., "15x" -> 15)
      const leverage = parseInt(livePositionBeforeClose.leverage.toString().replace('x', ''));
      
      logger.info(`Reconciling position before close: ${symbol} ${side} ${leverage}x`);
      const reconciliation = await this.databaseClient.reconcilePosition(dbSymbol, side, leverage, livePositionBeforeClose);
      
      if (!reconciliation.reconciled) {
        logger.error(`Reconciliation failed for ${symbol}: ${reconciliation.reason}`);
        // Continue anyway, but log the issue
      } else {
        logger.info(`Reconciliation completed: ${reconciliation.action} - ${reconciliation.reason}`);
      }
      
      const closeOrder = await this.asterdexClient.closePosition(symbol, reason);
      
      if (closeOrder) {
        logger.info(`Position closed successfully: ${symbol}`);
        
        // Wait a moment for the position to be closed, then get accurate data
        await this.sleep(1000); // Wait 1 second for position to settle
        
        // Get accurate position data using checkTrade to get realized PnL
        const positionData = await this.asterdexClient.client.checkTrade(symbol);
        const exitPrice = closeOrder.exitPrice || positionData.markPrice || null;
        console.log(`Using exit price for ${symbol}: ${exitPrice} (from closeOrder: ${closeOrder.exitPrice}, from positionData: ${positionData.markPrice})`);
        
        // Get current trade from database to calculate PnL and fees (after reconciliation)
        const currentTrade = await this.getCurrentTradeFromDatabase(symbol);
        if (!currentTrade) {
          logger.warn(`No open trade found for ${symbol} in database after reconciliation. This may indicate the position was already closed.`);
          
          // Try to find ANY trade for this symbol (regardless of status) to update it
          const anyTrade = await this.databaseClient.pool.query(`
            SELECT * FROM trades_log 
            WHERE symbol = $1 
            ORDER BY created_at DESC 
            LIMIT 1
          `, [this.convertSymbolForDatabase(symbol)]);
          
          if (anyTrade.rows.length > 0) {
            const trade = anyTrade.rows[0];
            logger.info(`Found existing trade ${trade.id} for ${symbol}, updating status to closed`);
            
            // Calculate PnL if we have entry price
            const realizedPnl = trade.entry_price ? trade.qty * (exitPrice - trade.entry_price) : null;
            
            // Calculate closing fee
            const closingFee = (trade.qty * exitPrice) * 0.0004;
            const totalFees = (parseFloat(trade.total_fees) || 0) + closingFee;
            
            // Update the trade to closed status
            await this.databaseClient.updateTrade(trade.id, {
              status: 'closed',
              exitPrice: exitPrice,
              pnl: realizedPnl,
              totalFees: totalFees,
              closedAt: new Date().toISOString(),
              meta: {
                ...trade.meta,
                reconciliation_close: true,
                reconciliation_reason: 'Position closed but not found in reconciliation'
              }
            });
            
            logger.info(`✅ Updated trade ${trade.id} status to closed`);
          }
          
          return {
            action: 'close_position',
            success: true,
            symbol: symbol,
            reason: 'Position was already closed or not found in database',
            reconciled: true
          };
        }
        
        // Calculate PnL as qty * (exit_price - entry_price)
        const realizedPnl = currentTrade.qty * (exitPrice - currentTrade.entry_price);
        
        // Calculate closing fee and update total fees
        const closingFee = (currentTrade.qty * exitPrice) * 0.0004;
        const totalFees = (parseFloat(currentTrade.total_fees) || 0) + closingFee;
        
        // Update database to mark position as closed with calculated PnL and exit price
        await this.updatePositionStatusInDatabase(symbol, 'closed', {
          exitPrice: exitPrice,
          pnl: realizedPnl,
          totalFees: totalFees,
          reason: reason,
          orderId: closeOrder.id
        });
        
        // Update trade action tracking
        if (this.tradingLoop) {
          this.tradingLoop.updateLastTradeActionTime('close', symbol);
        }
        
        return {
          action: 'close_position',
          success: true,
          symbol: symbol,
          orderId: closeOrder.id,
          reason: reason,
          existingPosition: validation.existingPosition
        };
      } else {
        return {
          action: 'close_position',
          success: false,
          symbol: symbol,
          error: 'No position found to close'
        };
      }
    } catch (error) {
      logger.error('Error closing position:', error);
      return {
        action: 'close_position',
        success: false,
        symbol: action.symbol,
        error: error.message
      };
    }
  }

  /**
   * Execute modify orders action
   * @param {Object} action - Modify orders action
   * @returns {Promise<Object>} Execution result
   */
  async executeModifyOrders(action) {
    try {
      const { symbol, stop_loss, take_profit, reason } = action;
      
      if (!symbol) {
        throw new Error('Symbol is required for modify orders');
      }
      
      const modifiedOrders = await this.asterdexClient.modifyOrders(symbol, stop_loss, take_profit, reason);
      
      logger.info(`Orders modified successfully: ${symbol}`);
      
      return {
        action: 'modify_orders',
        success: true,
        symbol: symbol,
        stop_loss: stop_loss,
        take_profit: take_profit,
        reason: reason
      };
    } catch (error) {
      logger.error('Error modifying orders:', error);
      return {
        action: 'modify_orders',
        success: false,
        error: error.message
      };
    }
  }

  /**
   * Execute log note action
   * @param {Object} action - Log note action
   * @returns {Promise<Object>} Execution result
   */
  async executeLogNote(action) {
    try {
      const { reason, details } = action;
      
      logger.info(`AI Note: ${reason}`, details || '');
      
      return {
        action: 'log_note',
        success: true,
        reason: reason,
        details: details
      };
    } catch (error) {
      logger.error('Error logging note:', error);
      return {
        action: 'log_note',
        success: false,
        error: error.message
      };
    }
  }

  /**
   * Execute set risk action
   * @param {Object} action - Set risk action
   * @returns {Promise<Object>} Execution result
   */
  async executeSetRisk(action) {
    try {
      const { max_account_risk_pct, per_trade_risk_pct } = action;
      
      // Update config
      this.config.MAX_ACCOUNT_RISK_PCT = max_account_risk_pct;
      this.config.PER_TRADE_RISK_PCT = per_trade_risk_pct;
      
      logger.info(`Risk parameters updated: Account=${max_account_risk_pct}%, Trade=${per_trade_risk_pct}%`);
      
      return {
        action: 'set_risk',
        success: true,
        max_account_risk_pct: max_account_risk_pct,
        per_trade_risk_pct: per_trade_risk_pct
      };
    } catch (error) {
      logger.error('Error setting risk:', error);
      return {
        action: 'set_risk',
        success: false,
        error: error.message
      };
    }
  }

  /**
   * Execute get positions action
   * @param {Object} action - Get positions action
   * @returns {Promise<Object>} Execution result
   */
  async executeGetPositions(action) {
    try {
      const positions = await this.asterdexClient.getPositions();
      
      logger.info(`Retrieved ${positions.length} positions`);
      
      return {
        action: 'get_positions',
        success: true,
        positions: positions,
        count: positions.length
      };
    } catch (error) {
      logger.error('Error getting positions:', error);
      return {
        action: 'get_positions',
        success: false,
        error: error.message
      };
    }
  }

  /**
   * Ensure only one side per symbol (position exclusivity)
   * @param {string} symbol - Trading symbol
   * @param {string} desiredSide - Desired position side
   * @returns {Promise<Object>} Flip operation result
   */
  async ensureOneSideOnly(symbol, desiredSide) {
    try {
      const position = await this.getCachedPosition(symbol);
      
      if (!position) {
        logger.info(`No existing position for ${symbol}, proceeding with ${desiredSide}`);
        return {
          action: 'none',
          reason: 'No existing position'
        };
      }
      
      const currentSide = position.side;
      
      if (currentSide === desiredSide) {
        logger.info(`Same direction position exists for ${symbol} (${currentSide}), proceeding`);
        return {
          action: 'none',
          reason: 'Same direction position exists'
        };
      }
      
      // Opposite direction: close first, then open
      logger.warn(`Opposite position detected for ${symbol}: ${currentSide} -> ${desiredSide}. Executing flip.`);
      
      // Step 1: Close existing position
      const closeResult = await this.executeClosePosition({
        symbol: symbol,
        reason: `Flip to ${desiredSide}`
      });
      
      if (!closeResult.success) {
        throw new Error(`Failed to close existing position for flip: ${closeResult.error}`);
      }
      
      // Step 2: Wait for settlement (200-500ms as specified)
      const settlementDelay = 300; // 300ms delay
      logger.info(`Waiting ${settlementDelay}ms for position settlement...`);
      await this.sleep(settlementDelay);
      
      // Step 3: Verify position is closed
      const verifyPosition = await this.getCachedPosition(symbol);
      if (verifyPosition) {
        logger.warn(`Position still exists after close attempt, waiting additional 200ms...`);
        await this.sleep(200);
      }
      
      logger.info(`Position flip completed for ${symbol}: ${currentSide} -> ${desiredSide}`);
      
      return {
        action: 'flip',
        reason: `Flipped from ${currentSide} to ${desiredSide}`,
        closedPosition: closeResult,
        settlementDelay: settlementDelay
      };
      
    } catch (error) {
      logger.error(`Error in ensureOneSideOnly for ${symbol}:`, error);
      throw error;
    }
  }

  /**
   * Get cached position data
   * @param {string} symbol - Trading symbol
   * @returns {Promise<Object|null>} Position or null
   */
  async getCachedPosition(symbol) {
    const now = Date.now();
    
    // Update cache if needed
    if (now - this.lastCacheUpdate > this.cacheTimeout) {
      try {
        const positions = await this.asterdexClient.getPositions();
        this.positionCache.clear();
        positions.forEach(pos => {
          this.positionCache.set(pos.symbol, pos);
        });
        this.lastCacheUpdate = now;
      } catch (error) {
        logger.warn('Failed to update position cache:', error);
      }
    }
    
    return this.positionCache.get(symbol) || null;
  }

  /**
   * Calculate risk amount for a trade
   * @param {string} symbol - Trading symbol
   * @param {number} qty - Order quantity
   * @param {number} stopLoss - Stop loss price
   * @param {number} takeProfit - Take profit price
   * @returns {number} Risk amount in USD
   */
  calculateRiskAmount(symbol, qty, stopLoss, takeProfit) {
    // Simplified risk calculation
    // In a real implementation, this would use current market price
    const currentPrice = this.getEstimatedPrice(symbol);
    const stopLossDistance = Math.abs(currentPrice - (stopLoss || currentPrice * 0.98));
    const riskPerUnit = stopLossDistance;
    return qty * riskPerUnit;
  }

  /**
   * Get estimated price for symbol
   * @param {string} symbol - Trading symbol
   * @returns {number} Estimated price
   */
  getEstimatedPrice(symbol) {
    const basePrices = {
      'BTCUSDT': 50000,
      'ETHUSDT': 3000,
      'SOLUSDT': 100,
      'BNBUSDT': 300,
      'XRPUSDT': 0.5,
      'DOGEUSDT': 0.08
    };
    return basePrices[symbol] || 100;
  }

  /**
   * Sleep utility
   * @param {number} ms - Milliseconds to sleep
   * @returns {Promise} Sleep promise
   */
  sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  /**
   * Convert symbol for database storage
   * @param {string} symbol - Trading symbol (e.g., BNBUSDT)
   * @returns {string} Database symbol (e.g., BNB)
   */
  convertSymbolForDatabase(symbol) {
    // Keep full symbol format (ASTERUSDT, BTCUSDT, etc.) for consistency with API calls
    return symbol;
  }

  /**
   * Log trade to database
   * @param {Object} tradeData - Trade data
   */
  async logTradeToDatabase(tradeData) {
    try {
      if (!this.databaseClient) {
        logger.warn('Database client not initialized, skipping trade logging');
        return;
      }
      
      await this.databaseClient.logTrade(tradeData);
      logger.info(`Trade logged to database: ${tradeData.symbol} ${tradeData.side}`);
    } catch (error) {
      logger.error('Failed to log trade to database:', error);
      // Don't throw - continue execution even if logging fails
    }
  }

  /**
   * Close trade in database
   * @param {string} tradeId - Trade ID to close
   * @param {number} exitPrice - Exit price
   * @param {number} pnl - Realized P&L
   * @param {Object} meta - Additional metadata
   */
  async closeTradeInDatabase(tradeId, exitPrice, pnl, meta = {}) {
    try {
      if (!this.databaseClient) {
        logger.warn('Database client not initialized, skipping trade closing');
        return;
      }
      
      await this.databaseClient.updateTrade(tradeId, {
        status: 'closed',
        exitPrice: exitPrice,
        pnl: pnl,
        totalFees: 0, // Could be calculated if needed
        meta: meta
      });
      
      logger.info(`Trade closed in database: ${tradeId} - P&L: ${pnl}`);
    } catch (error) {
      logger.error('Failed to close trade in database:', error);
      // Don't throw - continue execution even if logging fails
    }
  }

  /**
   * Update position status in database
   * @param {string} symbol - Trading symbol
   * @param {string} status - New status (closed, opened, etc.)
   * @param {Object} closeData - Close data (exit price, PnL, reason)
   */
  async updatePositionStatusInDatabase(symbol, status, closeData = {}) {
    if (!this.databaseClient) {
      logger.warn('No database client available for position status update');
      return;
    }

    try {
      const client = await this.databaseClient.pool.connect();
      const result = await client.query(
        `UPDATE trades_log 
         SET status = $2, 
             updated_at = now(), 
             exit_price = $3, 
             pnl = $4, 
             closed_at = now(),
             meta = meta || $5
         WHERE symbol = $1 AND status = 'opened'`,
        [
          symbol.replace('USDT', ''), // Convert BTCUSDT to BTC for database
          status,
          closeData.exitPrice,
          closeData.pnl,
          JSON.stringify({
            closeReason: closeData.reason,
            orderId: closeData.orderId,
            closedAt: new Date().toISOString()
          })
        ]
      );
      client.release();
      
      if (result.rowCount > 0) {
        logger.info(`✅ Position ${symbol} status updated to ${status} in database`);
      } else {
        logger.warn(`⚠️ No open position found for ${symbol} in database`);
      }
    } catch (error) {
      logger.error('Failed to update position status in database:', error);
    }
  }

  /**
   * Update trade in database
   * @param {string} tradeId - Trade ID
   * @param {Object} updateData - Update data
   */
  async updateTradeInDatabase(tradeId, updateData) {
    try {
      if (!this.databaseClient) {
        logger.warn('Database client not initialized, skipping trade update');
        return;
      }
      
      await this.databaseClient.updateTrade(tradeId, updateData);
      logger.info(`Trade updated in database: ${tradeId}`);
    } catch (error) {
      logger.error('Failed to update trade in database:', error);
      // Don't throw - continue execution even if logging fails
    }
  }

  /**
   * Get current price for a symbol
   * @param {string} symbol - Trading symbol
   * @returns {Promise<number>} Current price
   */
  async getCurrentPrice(symbol) {
    try {
      const ticker = await this.asterdexClient.getTicker(symbol);
      return parseFloat(ticker.price);
    } catch (error) {
      logger.error(`Failed to get current price for ${symbol}:`, error);
      return 0;
    }
  }

  /**
   * Sleep utility function
   * @param {number} ms - Milliseconds to sleep
   */
  sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  /**
   * Get current trade from database for a symbol
   * @param {string} symbol - Trading symbol
   * @returns {Promise<Object|null>} Current trade or null
   */
  async getCurrentTradeFromDatabase(symbol) {
    try {
      if (!this.databaseClient) {
        logger.warn('Database client not initialized, skipping trade lookup');
        return null;
      }
      
      // Get the most recent open trade for this symbol
      const query = `
        SELECT * FROM trades_log 
        WHERE symbol = $1 AND status = 'opened' 
        ORDER BY created_at DESC 
        LIMIT 1
      `;
      
      const result = await this.databaseClient.pool.query(query, [symbol]);
      return result.rows[0] || null;
    } catch (error) {
      logger.error('Failed to get current trade from database:', error);
      return null;
    }
  }

  /**
   * Get executor status
   * @returns {Object} Status information
   */
  getStatus() {
    return {
      cacheSize: this.positionCache.size,
      lastCacheUpdate: this.lastCacheUpdate,
      cacheTimeout: this.cacheTimeout,
      validator: this.validator.getStatus(),
      databaseClient: !!this.databaseClient
    };
  }
}
