/**
 * State payload generator for 3-minute trading loop
 * Generates comprehensive market data for AI decision making
 */

import { logger } from '../utils/logger.js';

export class StateGenerator {
  constructor(config) {
    this.config = config;
    this.symbols = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT', 'DOGEUSDT'];
  }

  /**
   * Generate complete state payload for AI analysis
   */
  async generateStatePayload(broker) {
    try {
      logger.info('Generating state payload for trading decision');
      
      const accountInfo = await broker.getAccountInfo();
      const positions = await broker.getPositions();
      
      const statePayload = {
        timestamp: new Date().toISOString(),
        account: {
          value_usd: accountInfo.accountValue,
          available_balance: accountInfo.availableBalance,
          total_pnl: accountInfo.totalPnL,
          positions_count: positions.length
        },
        positions: positions.map(pos => ({
          symbol: pos.symbol,
          side: pos.side,
          size: pos.size,
          entry_price: pos.entryPrice,
          mark_price: pos.markPrice,
          pnl: pos.pnl,
          leverage: pos.leverage,
          stop_loss: pos.stopLoss,
          take_profit: pos.takeProfit
        })),
        market_data: await this.generateMarketData(),
        risk_metrics: this.calculateRiskMetrics(accountInfo, positions),
        session_info: {
          trading_enabled: this.config.TRADING_ENABLED === 'true',
          max_account_risk_pct: this.config.MAX_ACCOUNT_RISK_PCT,
          per_trade_risk_pct: this.config.PER_TRADE_RISK_PCT
        }
      };

      logger.info(`State payload generated: ${positions.length} positions, ${this.symbols.length} symbols`);
      return this.formatStatePayload(statePayload);
      
    } catch (error) {
      logger.error('Error generating state payload:', error);
      throw error;
    }
  }

  /**
   * Generate market data for all symbols
   */
  async generateMarketData() {
    const marketData = {};
    
    for (const symbol of this.symbols) {
      marketData[symbol] = await this.generateSymbolData(symbol);
    }
    
    return marketData;
  }

  /**
   * Generate comprehensive data for a single symbol
   */
  async generateSymbolData(symbol) {
    // Mock data generation - replace with actual market data API calls
    const basePrice = this.getBasePrice(symbol);
    const volatility = 0.02; // 2% volatility
    
    const currentPrice = basePrice * (1 + (Math.random() - 0.5) * volatility);
    const priceChange = (Math.random() - 0.5) * 0.05; // ±5% change
    
    return {
      price: {
        current: currentPrice,
        change_24h: priceChange,
        change_24h_pct: (priceChange / basePrice) * 100
      },
      technical_indicators: {
        ema_20: currentPrice * (1 + (Math.random() - 0.5) * 0.01),
        ema_50: currentPrice * (1 + (Math.random() - 0.5) * 0.02),
        rsi_7: 30 + Math.random() * 40, // RSI between 30-70
        rsi_14: 30 + Math.random() * 40,
        macd: {
          line: (Math.random() - 0.5) * 100,
          signal: (Math.random() - 0.5) * 100,
          histogram: (Math.random() - 0.5) * 50
        },
        bollinger_bands: {
          upper: currentPrice * 1.02,
          middle: currentPrice,
          lower: currentPrice * 0.98
        }
      },
      market_microstructure: {
        funding_rate: (Math.random() - 0.5) * 0.001, // ±0.1% funding
        open_interest: 1000000 + Math.random() * 500000,
        open_interest_change: (Math.random() - 0.5) * 0.1,
        volume_24h: 10000000 + Math.random() * 5000000,
        volume_change: (Math.random() - 0.5) * 0.2
      },
      timeframe_analysis: {
        m1_trend: Math.random() > 0.5 ? 'bullish' : 'bearish',
        m5_trend: Math.random() > 0.5 ? 'bullish' : 'bearish',
        m15_trend: Math.random() > 0.5 ? 'bullish' : 'bearish',
        h1_trend: Math.random() > 0.5 ? 'bullish' : 'bearish',
        h4_trend: Math.random() > 0.5 ? 'bullish' : 'bearish',
        d1_trend: Math.random() > 0.5 ? 'bullish' : 'bearish'
      },
      support_resistance: {
        support_levels: [
          currentPrice * 0.95,
          currentPrice * 0.90,
          currentPrice * 0.85
        ],
        resistance_levels: [
          currentPrice * 1.05,
          currentPrice * 1.10,
          currentPrice * 1.15
        ]
      },
      volatility: {
        atr_14: currentPrice * 0.02,
        volatility_24h: volatility * 100
      }
    };
  }

  /**
   * Get base price for symbol (mock data)
   */
  getBasePrice(symbol) {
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
   * Calculate risk metrics
   */
  calculateRiskMetrics(accountInfo, positions) {
    const totalRisk = positions.reduce((sum, pos) => {
      const riskAmount = Math.abs(pos.size * pos.entryPrice * 0.02); // 2% stop loss assumption
      return sum + riskAmount;
    }, 0);
    
    const accountRiskPct = (totalRisk / accountInfo.accountValue) * 100;
    
    return {
      total_risk_usd: totalRisk,
      account_risk_pct: accountRiskPct,
      max_risk_usd: accountInfo.accountValue * (this.config.MAX_ACCOUNT_RISK_PCT / 100),
      risk_utilization: accountRiskPct / this.config.MAX_ACCOUNT_RISK_PCT
    };
  }

  /**
   * Format state payload as text for AI consumption
   */
  formatStatePayload(statePayload) {
    let formatted = `=== TRADING STATE PAYLOAD ===\n`;
    formatted += `Timestamp: ${statePayload.timestamp}\n\n`;
    
    // Account Information
    formatted += `ACCOUNT INFO:\n`;
    formatted += `- Account Value: $${statePayload.account.value_usd.toFixed(2)}\n`;
    formatted += `- Available Balance: $${statePayload.account.available_balance.toFixed(2)}\n`;
    formatted += `- Total PnL: $${statePayload.account.total_pnl.toFixed(2)}\n`;
    formatted += `- Open Positions: ${statePayload.account.positions_count}\n\n`;
    
    // Current Positions
    if (statePayload.positions.length > 0) {
      formatted += `CURRENT POSITIONS:\n`;
      statePayload.positions.forEach(pos => {
        formatted += `- ${pos.symbol} ${pos.side.toUpperCase()}: ${pos.size} @ $${pos.entry_price.toFixed(2)} (PnL: $${pos.pnl.toFixed(2)})\n`;
        formatted += `  SL: $${pos.stop_loss?.toFixed(2) || 'N/A'}, TP: $${pos.take_profit?.toFixed(2) || 'N/A'}\n`;
      });
      formatted += `\n`;
    }
    
    // Risk Metrics
    formatted += `RISK METRICS:\n`;
    formatted += `- Total Risk: $${statePayload.risk_metrics.total_risk_usd.toFixed(2)} (${statePayload.risk_metrics.account_risk_pct.toFixed(2)}% of account)\n`;
    formatted += `- Max Risk: $${statePayload.risk_metrics.max_risk_usd.toFixed(2)} (${statePayload.session_info.max_account_risk_pct}%)\n`;
    formatted += `- Risk Utilization: ${(statePayload.risk_metrics.risk_utilization * 100).toFixed(1)}%\n\n`;
    
    // Market Data (sample for BTC and ETH)
    const sampleSymbols = ['BTCUSDT', 'ETHUSDT'];
    formatted += `MARKET DATA (Sample):\n`;
    sampleSymbols.forEach(symbol => {
      const data = statePayload.market_data[symbol];
      formatted += `\n${symbol}:\n`;
      formatted += `- Price: $${data.price.current.toFixed(2)} (${data.price.change_24h_pct.toFixed(2)}%)\n`;
      formatted += `- EMA20: $${data.technical_indicators.ema_20.toFixed(2)}\n`;
      formatted += `- RSI(7): ${data.technical_indicators.rsi_7.toFixed(1)}\n`;
      formatted += `- MACD: ${data.technical_indicators.macd.histogram.toFixed(2)}\n`;
      formatted += `- Funding: ${(data.market_microstructure.funding_rate * 100).toFixed(4)}%\n`;
      formatted += `- OI Change: ${(data.market_microstructure.open_interest_change * 100).toFixed(2)}%\n`;
      formatted += `- 4H Trend: ${data.timeframe_analysis.h4_trend}\n`;
    });
    
    formatted += `\n=== END STATE PAYLOAD ===\n`;
    
    return formatted;
  }
}
