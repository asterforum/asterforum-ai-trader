/**
 * Broker interface with position exclusivity enforcement
 * Ensures only one direction per symbol at any time
 */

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
 * Mock broker implementation
 * Replace with actual exchange integration
 */
export class MockBroker {
  constructor(config) {
    this.config = config;
    this.positions = new Map();
    this.orders = new Map();
    this.accountValue = config.ACCOUNT_VALUE_USD || 10000;
  }

  /**
   * Get position by symbol
   */
  async getPositionBySymbol(symbol) {
    const position = this.positions.get(symbol);
    if (!position) return null;
    
    return {
      symbol: position.symbol,
      side: position.side,
      size: position.size,
      entryPrice: position.entryPrice,
      markPrice: position.markPrice,
      pnl: position.pnl,
      leverage: position.leverage
    };
  }

  /**
   * Get all positions
   */
  async getPositions() {
    const positions = Array.from(this.positions.values());
    logger.info(`Retrieved ${positions.length} positions`);
    return positions;
  }

  /**
   * Place order with position exclusivity enforcement
   */
  async placeOrder(args) {
    const { symbol, side, qty, leverage, entry, limit_price, stop_loss, take_profit, invalidation, rationale, confidence } = args;
    
    logger.info(`Placing ${side} order for ${symbol}: ${qty} @ ${entry} (confidence: ${confidence})`);
    
    // Enforce position exclusivity
    await ensureOneSideOnly(symbol, side, this);
    
    // Validate risk parameters
    const riskAmount = this.calculateRiskAmount(symbol, qty, stop_loss, take_profit);
    const maxRisk = this.accountValue * (this.config.PER_TRADE_RISK_PCT / 100);
    
    if (riskAmount > maxRisk) {
      throw new Error(`Risk amount ${riskAmount} exceeds max per-trade risk ${maxRisk}`);
    }
    
    // Create order (mock implementation)
    const orderId = `order_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    const order = {
      id: orderId,
      symbol,
      side,
      qty,
      leverage,
      entry,
      limit_price,
      stop_loss,
      take_profit,
      invalidation,
      rationale,
      confidence,
      status: 'pending',
      timestamp: new Date().toISOString()
    };
    
    this.orders.set(orderId, order);
    
    // If market order, simulate immediate fill
    if (entry === 'market') {
      await this.simulateOrderFill(orderId, symbol, side);
    }
    
    logger.info(`Order placed: ${orderId}`);
    return order;
  }

  /**
   * Close position
   */
  async closePosition(symbol, reason) {
    const position = this.positions.get(symbol);
    if (!position) {
      logger.warn(`No position found for ${symbol}`);
      return null;
    }
    
    logger.info(`Closing position for ${symbol}: ${reason}`);
    
    // Create close order
    const closeOrder = {
      id: `close_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
      symbol,
      side: position.side === 'long' ? 'short' : 'long',
      qty: position.size,
      entry: 'market',
      reason,
      timestamp: new Date().toISOString()
    };
    
    // Remove position
    this.positions.delete(symbol);
    
    logger.info(`Position closed for ${symbol}`);
    return closeOrder;
  }

  /**
   * Modify orders (attach/adjust stop-loss and take-profit)
   */
  async modifyOrders(symbol, stop_loss, take_profit, reason) {
    logger.info(`Modifying orders for ${symbol}: SL=${stop_loss}, TP=${take_profit}`);
    
    // Find orders for this symbol
    const symbolOrders = Array.from(this.orders.values()).filter(order => order.symbol === symbol);
    
    for (const order of symbolOrders) {
      order.stop_loss = stop_loss;
      order.take_profit = take_profit;
      order.modified_at = new Date().toISOString();
    }
    
    logger.info(`Orders modified for ${symbol}`);
    return symbolOrders;
  }

  /**
   * Flip position (close current, open opposite)
   */
  async flipPosition(args) {
    const { symbol, side, qty, leverage, entry, limit_price, stop_loss, take_profit, invalidation, rationale, confidence } = args;
    
    logger.info(`Flipping position for ${symbol}: ${side}`);
    
    // Close existing position first
    await this.closePosition(symbol, `Flip to ${side}`);
    
    // Small delay for settlement
    await sleep(200);
    
    // Place new order
    return await this.placeOrder(args);
  }

  /**
   * Calculate risk amount for a trade
   */
  calculateRiskAmount(symbol, qty, stopLoss, takeProfit) {
    // Mock calculation - replace with actual price data
    const currentPrice = 50000; // Mock BTC price
    const stopLossDistance = Math.abs(currentPrice - stopLoss);
    const riskPerUnit = stopLossDistance;
    return qty * riskPerUnit;
  }

  /**
   * Simulate order fill (mock implementation)
   */
  async simulateOrderFill(orderId, symbol, side) {
    const order = this.orders.get(orderId);
    if (!order) return;
    
    // Mock fill
    const fillPrice = 50000 + (Math.random() - 0.5) * 1000; // Mock price around 50k
    
    const position = {
      symbol,
      side,
      size: order.qty,
      entryPrice: fillPrice,
      markPrice: fillPrice,
      pnl: 0,
      leverage: order.leverage,
      stopLoss: order.stop_loss,
      takeProfit: order.take_profit,
      createdAt: new Date().toISOString()
    };
    
    this.positions.set(symbol, position);
    order.status = 'filled';
    order.fillPrice = fillPrice;
    order.filledAt = new Date().toISOString();
    
    logger.info(`Order filled: ${orderId} @ ${fillPrice}`);
  }

  /**
   * Get account information
   */
  async getAccountInfo() {
    return {
      accountValue: this.accountValue,
      availableBalance: this.accountValue * 0.8, // Mock available balance
      totalPnL: Array.from(this.positions.values()).reduce((sum, pos) => sum + pos.pnl, 0),
      positions: Array.from(this.positions.values()),
      orders: Array.from(this.orders.values())
    };
  }
}

/**
 * Create broker instance
 */
export function createBroker(config) {
  return new MockBroker(config);
}
