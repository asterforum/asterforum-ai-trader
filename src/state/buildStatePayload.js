/**
 * State Payload Builder
 * Aggregates market data, account info, and positions into a comprehensive state payload
 */

import { logger } from '../utils/logger.js';
import { calculateAllIndicators } from '../indicators/ta.js';

export class StatePayloadBuilder {
  constructor(config, asterdexClient, mexcClient, tradingLoop = null, databaseClient = null) {
    this.config = config;
    this.asterdexClient = asterdexClient;
    this.mexcClient = mexcClient;
    this.tradingLoop = tradingLoop; // Reference to trading loop for last trade action time
    this.databaseClient = databaseClient; // Reference to database client for TP/SL targets
    this.symbols = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'ASTERUSDT'];
    this.startTime = Date.now();
    this.invocationCount = 0;
  }

  /**
   * Build comprehensive state payload
   * @returns {Promise<string>} Formatted state payload text
   */
  async buildStatePayload() {
    try {
      this.invocationCount++;
      const currentTime = new Date();
      
      // Calculate minutes since last trade action, or since start if no trades yet
      let minutesSinceLastAction;
      if (this.tradingLoop && this.tradingLoop.lastTradeActionTime) {
        minutesSinceLastAction = Math.floor((Date.now() - this.tradingLoop.lastTradeActionTime) / 60000);
        logger.info(`Timer: ${minutesSinceLastAction} minutes since last trade action`);
      } else {
        minutesSinceLastAction = Math.floor((Date.now() - this.startTime) / 60000);
        logger.info(`Timer: ${minutesSinceLastAction} minutes since trading session started (no trades yet)`);
      }
      
      logger.info(`Building state payload #${this.invocationCount}`);
      
      // Get account information
      const accountInfo = await this.getAccountInfo();
      
      // Get positions
      const positions = await this.getPositions();
      
      // Get market data for all symbols
      const marketData = await this.getMarketDataForAllSymbols();
      
      // Calculate Sharpe ratio
      const sharpeRatio = this.calculateSharpeRatio(accountInfo, positions);
      
      // Get TP/SL targets for reminders (only if database client is available)
      let tpslTargets = [];
      if (this.databaseClient) {
        try {
          tpslTargets = await this.databaseClient.getActiveTPSLTargets();
        } catch (error) {
          logger.warn('Failed to get TP/SL targets:', error);
          tpslTargets = [];
        }
      }
      
      // Build the state payload
      let payload = `It has been ${minutesSinceLastAction} minutes since your last trade action. The current time is ${currentTime.toISOString()} and you've been invoked ${this.invocationCount} times. Below, we are providing you with a variety of state data, price data, and predictive signals so you can discover alpha. Below that is your current account information, value, performance, positions, etc.\n\n`;
      
      // Add TP/SL reminders if any exist
      if (tpslTargets.length > 0) {
        payload += `ACTIVE TP/SL TARGETS REMINDER:\n`;
        for (const target of tpslTargets) {
          const tpText = target.take_profit ? `TP=${target.take_profit}` : '';
          const slText = target.stop_loss ? `SL=${target.stop_loss}` : '';
          const trailingText = target.trailing_stop ? `Trailing=${target.trailing_stop}` : '';
          const targetsText = [tpText, slText, trailingText].filter(Boolean).join(', ');
          
          payload += `• ${target.symbol} ${target.side.toUpperCase()}: ${targetsText}`;
          if (target.notes) {
            payload += ` (${target.notes})`;
          }
          payload += `\n`;
        }
        payload += `\n`;
      }
      
      payload += `ALL OF THE PRICE OR SIGNAL DATA BELOW IS ORDERED: OLDEST → NEWEST\n\n`;
      payload += `TIMEFRAME POLICY:\n`;
      payload += `- Primary decision timeframe: 1 hour (act only on 1h close)\n`;
      payload += `- Confirmation timeframes: 4 hours and 1 day\n`;
      payload += `- POLICY: Open only if 1h signal aligns with 4h trend (and not contradicted by 1d)\n\n`;
      
      // Add leverage rules directly in the payload
      payload += `YOU NEED TO MAKE ORDERS IN BETWEEN THESE LEVERAGE INTERVALS. HERE IS YOUR LEVERAGE INTERVAL FOR COINS:\n\n`;
      payload += `BTC: 10-20X\n`;
      payload += `ETH: 10-20X\n`;
      payload += `ASTER: 3-10X\n`;
      payload += `SOL: 5-15X\n`;
      payload += `BNB: 5-15X\n\n`;
      
      // CRITICAL WARNING: TP/SL enforcement (only add the enforcement notice, not duplicate the targets)
      if (tpslTargets && tpslTargets.length > 0) {
        payload += `⚠️ CRITICAL WARNING: PLEASE BE ADVISED THAT YOU CAN NOT CLOSE THESE TRADES BEFORE TP OR SL HITS. SO MAKE SURE TO SET TP/SL WISELY.\n\n`;
      }
      
      payload += `CURRENT MARKET STATE FOR ALL COINS\n`;
      
      // Add market data for each symbol
      for (const symbol of this.symbols) {
        const symbolData = marketData[symbol];
        if (symbolData) {
          payload += await this.formatSymbolData(symbol, symbolData);
        }
      }
      
      // Add account information
      payload += `\nHERE IS YOUR ACCOUNT INFORMATION & PERFORMANCE\n`;
      payload += `Current Total Return (percent): ${((accountInfo.totalPnL / accountInfo.accountValue) * 100).toFixed(2)}\n`;
      payload += `Available Cash: ${accountInfo.availableBalance.toFixed(2)}\n`;
      payload += `Current Account Value: ${accountInfo.accountValue.toFixed(2)}\n`;
      payload += `Current live positions & performance: `;
      
      if (positions.length > 0) {
        // Filter positions to only show our target symbols
        const targetSymbols = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'ASTERUSDT', 'BNBUSDT'];
        const filteredPositions = positions.filter(pos => targetSymbols.includes(pos.symbol));
        
        if (filteredPositions.length > 0) {
          // Check if any positions actually exist (have size and entry > 0)
          const existingPositions = filteredPositions.filter(pos => 
            pos.size && pos.size !== 'undefined' && pos.size > 0 && 
            pos.entryPrice && pos.entryPrice !== 'undefined' && pos.entryPrice > 0
          );
          
          if (existingPositions.length > 0) {
            existingPositions.forEach(pos => {
              payload += `{symbol:${pos.symbol},side:${pos.side},size:${pos.size},entry:${pos.entryPrice},current:${pos.markPrice},pnl:${pos.pnl},leverage:${pos.leverage},sl:${pos.stopLoss || 'N/A'},tp:${pos.takeProfit || 'N/A'}} `;
            });
          } else {
            // No actual positions exist, show which symbols don't have positions
            const symbolsWithoutPositions = targetSymbols.map(symbol => {
              const pos = filteredPositions.find(p => p.symbol === symbol);
              if (!pos || !pos.size || pos.size === 'undefined' || pos.size <= 0 || 
                  !pos.entryPrice || pos.entryPrice === 'undefined' || pos.entryPrice <= 0) {
                return `${symbol} position doesn't exist`;
              }
              return null;
            }).filter(Boolean);
            
            if (symbolsWithoutPositions.length > 0) {
              payload += symbolsWithoutPositions.join(', ') + ' ';
            } else {
              payload += `none `;
            }
          }
        } else {
          payload += `none `;
        }
      } else {
        payload += `none `;
      }
      
      payload += `\nSharpe Ratio: ${sharpeRatio.toFixed(2)}\n`;
      
      logger.info(`State payload built successfully: ${positions.length} positions, ${this.symbols.length} symbols`);
      return payload;
      
    } catch (error) {
      logger.error('Error building state payload:', error);
      throw error;
    }
  }

  /**
   * Get account information
   * @returns {Promise<Object>} Account information
   */
  async getAccountInfo() {
    try {
      const accountInfo = await this.asterdexClient.getAccountInfo();
      return {
        accountValue: accountInfo.accountValue || 0,
        availableBalance: accountInfo.availableBalance || 0,
        totalPnL: accountInfo.totalPnL || 0,
        totalMarginBalance: accountInfo.totalMarginBalance || 0
      };
    } catch (error) {
      logger.error('Failed to get account info:', error);
      // Return mock data for testing
      return {
        accountValue: this.config.ACCOUNT_VALUE_USD || 10000,
        availableBalance: (this.config.ACCOUNT_VALUE_USD || 10000) * 0.8,
        totalPnL: 0,
        totalMarginBalance: this.config.ACCOUNT_VALUE_USD || 10000
      };
    }
  }

  /**
   * Get positions
   * @returns {Promise<Array>} Array of positions
   */
  async getPositions() {
    try {
      const positions = await this.asterdexClient.getPositions();
      
      const mappedPositions = await Promise.all(positions.map(async pos => {
        // Get TP/SL targets from database if they exist
        let stopLoss = pos.stopLoss;
        let takeProfit = pos.takeProfit;
        
        // Convert symbol to database format (BTCUSDT -> BTC)
        const dbSymbol = pos.symbol.replace('USDT', '');
        const dbSide = pos.side.toLowerCase() === 'buy' ? 'long' : 'short';
        
        // Try to get TP/SL from database
        if (this.databaseClient && !this.databaseClient.mockMode) {
          try {
            const query = `
              SELECT take_profit, stop_loss FROM trades_log 
              WHERE symbol = $1 AND side = $2 AND status = 'opened'
              ORDER BY created_at DESC 
              LIMIT 1
            `;
            const result = await this.databaseClient.pool.query(query, [dbSymbol, dbSide]);
            if (result.rows.length > 0 && result.rows[0]) {
              takeProfit = result.rows[0].take_profit || null;
              stopLoss = result.rows[0].stop_loss || null;
            }
          } catch (dbError) {
            // If DB query fails, use the values from asterdex client
            logger.debug(`Could not fetch TP/SL from database for ${dbSymbol}:`, dbError);
          }
        }
        
        return {
          symbol: pos.symbol,
          side: pos.side,
          size: pos.size,
          entryPrice: pos.entryPrice,
          markPrice: pos.markPrice,
          pnl: pos.pnl,
          leverage: pos.leverage,
          stopLoss: stopLoss,
          takeProfit: takeProfit,
          notional: pos.notional,
          liquidationPrice: pos.liquidationPrice
        };
      }));
      
      return mappedPositions;
    } catch (error) {
      logger.error('Failed to get positions:', error);
      return [];
    }
  }

  /**
   * Get market data for all symbols
   * @returns {Promise<Object>} Market data for all symbols
   */
  async getMarketDataForAllSymbols() {
    const marketData = {};
    
    for (const symbol of this.symbols) {
      try {
        marketData[symbol] = await this.getSymbolMarketData(symbol);
      } catch (error) {
        logger.error(`Failed to get market data for ${symbol}:`, error);
        marketData[symbol] = this.getMockSymbolData(symbol);
      }
    }
    
    return marketData;
  }

  /**
   * Get market data for a single symbol
   * @param {string} symbol - Trading symbol
   * @returns {Promise<Object>} Symbol market data
   */
  async getSymbolMarketData(symbol) {
    try {
      // Try Asterdex first - get more data points for proper indicator calculation
      // Primary decision timeframe: 1 hour
      const [ticker, klines] = await Promise.allSettled([
        this.asterdexClient.getTicker(symbol),
        this.asterdexClient.getKlines(symbol, '1h', 100) // 1-hour intervals for primary decisions
      ]);

      const currentPrice = ticker.status === 'fulfilled' ? ticker.value.lastPrice : 50000;
      const priceData = klines.status === 'fulfilled' ? klines.value : [];
      
      // Convert kline arrays to objects for easier processing
      // AsterDEX API returns klines as arrays, then converts to objects in the wrapper
      // If already objects, use directly; if arrays, parse them
      const processedKlines = priceData.map(kline => {
        if (Array.isArray(kline)) {
          // Raw API format: [openTime, open, high, low, close, volume, closeTime, ...]
          return {
            openTime: parseInt(kline[0]),
            open: parseFloat(kline[1]),
            high: parseFloat(kline[2]),
            low: parseFloat(kline[3]),
            close: parseFloat(kline[4]),
            volume: parseFloat(kline[5]),
            closeTime: parseInt(kline[6]),
            quoteVolume: parseFloat(kline[7]),
            trades: parseInt(kline[8]),
            takerBuyBase: parseFloat(kline[9]),
            takerBuyQuote: parseFloat(kline[10])
          };
        } else {
          // Already converted to object by wrapper
          return {
            openTime: parseInt(kline.openTime),
            open: parseFloat(kline.open),
            high: parseFloat(kline.high),
            low: parseFloat(kline.low),
            close: parseFloat(kline.close),
            volume: parseFloat(kline.volume),
            closeTime: parseInt(kline.closeTime),
            quoteVolume: parseFloat(kline.quoteVolume),
            trades: parseInt(kline.trades),
            takerBuyBase: parseFloat(kline.takerBuyBaseVolume || kline.takerBuyBase),
            takerBuyQuote: parseFloat(kline.takerBuyQuoteVolume || kline.takerBuyQuote)
          };
        }
      });
      
      // Ensure data is in chronological order (oldest → newest)
      const sortedPriceData = processedKlines.sort((a, b) => a.openTime - b.openTime);
      
      // Log data ordering for debugging
      if (sortedPriceData.length > 0) {
        try {
          const firstOpenTime = sortedPriceData[0].openTime;
          const lastOpenTime = sortedPriceData[sortedPriceData.length - 1].openTime;
          const firstTime = new Date(firstOpenTime).toISOString();
          const lastTime = new Date(lastOpenTime).toISOString();
          console.log(`📊 ${symbol} Data Order: ${firstTime} → ${lastTime} (${sortedPriceData.length} points)`);
        } catch (error) {
          console.log(`📊 ${symbol} Data: ${sortedPriceData.length} points (timestamps could not be parsed)`);
        }
      }
      
      // Calculate technical indicators with OHLC data
      const prices = sortedPriceData.map(k => k.close);
      const ohlc = sortedPriceData.map(k => ({ open: k.open, high: k.high, low: k.low, close: k.close }));
      const indicators = calculateAllIndicators(prices, ohlc);
      
      // Get 4h data for confirmation - get enough data for indicators
      let h4Indicators = { latest: { ema20: currentPrice, ema50: currentPrice, atr3: currentPrice * 0.02, atr14: currentPrice * 0.02 }, macd: { histogram: [] }, rsi14: [] };
      try {
        const h4Klines = await this.asterdexClient.getKlines(symbol, '4h', 100); // Get 100 bars for proper indicators
        const processedH4Klines = h4Klines.map(kline => {
          if (Array.isArray(kline)) {
            return {
              openTime: parseInt(kline[0]),
              open: parseFloat(kline[1]),
              high: parseFloat(kline[2]),
              low: parseFloat(kline[3]),
              close: parseFloat(kline[4]),
              volume: parseFloat(kline[5]),
              closeTime: parseInt(kline[6]),
              quoteVolume: parseFloat(kline[7]),
              trades: parseInt(kline[8]),
              takerBuyBase: parseFloat(kline[9]),
              takerBuyQuote: parseFloat(kline[10])
            };
          } else {
            return {
              openTime: parseInt(kline.openTime),
              open: parseFloat(kline.open),
              high: parseFloat(kline.high),
              low: parseFloat(kline.low),
              close: parseFloat(kline.close),
              volume: parseFloat(kline.volume),
              closeTime: parseInt(kline.closeTime),
              quoteVolume: parseFloat(kline.quoteVolume),
              trades: parseInt(kline.trades),
              takerBuyBase: parseFloat(kline.takerBuyBaseVolume || kline.takerBuyBase),
              takerBuyQuote: parseFloat(kline.takerBuyQuoteVolume || kline.takerBuyQuote)
            };
          }
        });
        const sortedH4Data = processedH4Klines.sort((a, b) => a.openTime - b.openTime);
        const h4Prices = sortedH4Data.map(k => k.close);
        const h4Ohlc = sortedH4Data.map(k => ({ open: k.open, high: k.high, low: k.low, close: k.close }));
        h4Indicators = calculateAllIndicators(h4Prices, h4Ohlc);
        
        // Store h4Data for volume calculation
        h4Indicators.h4Data = sortedH4Data;
      } catch (h4Error) {
        logger.warn(`Failed to get 4h data for ${symbol}, using defaults`);
      }
      
      // Get 1d data for daily confirmation
      let d1Indicators = { latest: { ema20: currentPrice, ema50: currentPrice, atr3: currentPrice * 0.02, atr14: currentPrice * 0.02 }, macd: { histogram: [] }, rsi14: [] };
      try {
        const d1Klines = await this.asterdexClient.getKlines(symbol, '1d', 100); // Get 100 bars for proper indicators
        const processedD1Klines = d1Klines.map(kline => {
          if (Array.isArray(kline)) {
            return {
              openTime: parseInt(kline[0]),
              open: parseFloat(kline[1]),
              high: parseFloat(kline[2]),
              low: parseFloat(kline[3]),
              close: parseFloat(kline[4]),
              volume: parseFloat(kline[5]),
              closeTime: parseInt(kline[6]),
              quoteVolume: parseFloat(kline[7]),
              trades: parseInt(kline[8]),
              takerBuyBase: parseFloat(kline[9]),
              takerBuyQuote: parseFloat(kline[10])
            };
          } else {
            return {
              openTime: parseInt(kline.openTime),
              open: parseFloat(kline.open),
              high: parseFloat(kline.high),
              low: parseFloat(kline.low),
              close: parseFloat(kline.close),
              volume: parseFloat(kline.volume),
              closeTime: parseInt(kline.closeTime),
              quoteVolume: parseFloat(kline.quoteVolume),
              trades: parseInt(kline.trades),
              takerBuyBase: parseFloat(kline.takerBuyBaseVolume || kline.takerBuyBase),
              takerBuyQuote: parseFloat(kline.takerBuyQuoteVolume || kline.takerBuyQuote)
            };
          }
        });
        const sortedD1Data = processedD1Klines.sort((a, b) => a.openTime - b.openTime);
        const d1Prices = sortedD1Data.map(k => k.close);
        const d1Ohlc = sortedD1Data.map(k => ({ open: k.open, high: k.high, low: k.low, close: k.close }));
        d1Indicators = calculateAllIndicators(d1Prices, d1Ohlc);
        
        // Store d1Data for volume calculation
        d1Indicators.d1Data = sortedD1Data;
      } catch (d1Error) {
        logger.warn(`Failed to get 1d data for ${symbol}, using defaults`);
      }
      
      return {
        currentPrice: currentPrice,
        currentEMA20: indicators.latest.ema20 || currentPrice,
        currentMACD: indicators.latest.macdHistogram || 0,
        currentRSI7: indicators.latest.rsi7 || 50,
        currentRSI14: indicators.latest.rsi14 || 50,
        fundingRate: (Math.random() - 0.5) * 0.001, // Mock funding rate
        openInterest: 1000000 + Math.random() * 500000, // Mock open interest
        intradaySeries: {
          midPrices: prices.slice(-10), // Last 10 points (oldest → newest)
          ema20: indicators.ema20.slice(-10),
          macd: indicators.macd.histogram.slice(-10),
          rsi7: indicators.rsi7.slice(-10),
          rsi14: indicators.rsi14.slice(-10)
        },
        h4Context: {
          ema20: h4Indicators.latest.ema20 || currentPrice,
          ema50: h4Indicators.latest.ema50 || currentPrice,
          atr3: h4Indicators.latest.atr3 || currentPrice * 0.02,
          atr14: h4Indicators.latest.atr14 || currentPrice * 0.02,
          volume: (h4Indicators.h4Data && h4Indicators.h4Data.length > 0) ? h4Indicators.h4Data[h4Indicators.h4Data.length - 1].volume : 0,
          avgVolume: (h4Indicators.h4Data && h4Indicators.h4Data.length > 0) ? h4Indicators.h4Data.reduce((sum, k) => sum + (k.volume || 0), 0) / h4Indicators.h4Data.length : 0,
          macd: h4Indicators.macd.histogram.slice(-10),
          rsi14: h4Indicators.rsi14.slice(-10)
        },
        d1Context: {
          ema20: d1Indicators.latest.ema20 || currentPrice,
          ema50: d1Indicators.latest.ema50 || currentPrice,
          atr3: d1Indicators.latest.atr3 || currentPrice * 0.02,
          atr14: d1Indicators.latest.atr14 || currentPrice * 0.02,
          volume: (d1Indicators.d1Data && d1Indicators.d1Data.length > 0) ? d1Indicators.d1Data[d1Indicators.d1Data.length - 1].volume : 0,
          avgVolume: (d1Indicators.d1Data && d1Indicators.d1Data.length > 0) ? d1Indicators.d1Data.reduce((sum, k) => sum + (k.volume || 0), 0) / d1Indicators.d1Data.length : 0,
          macd: d1Indicators.macd.histogram.slice(-10),
          rsi14: d1Indicators.rsi14.slice(-10)
        }
      };
    } catch (error) {
      logger.error(`Error getting market data for ${symbol}:`, error);
      return this.getMockSymbolData(symbol);
    }
  }

  /**
   * Get mock symbol data for testing
   * @param {string} symbol - Trading symbol
   * @returns {Object} Mock symbol data
   */
  getMockSymbolData(symbol) {
    const basePrice = this.getBasePrice(symbol);
    const currentPrice = basePrice * (1 + (Math.random() - 0.5) * 0.02);
    
    return {
      currentPrice: currentPrice,
      currentEMA20: currentPrice * (1 + (Math.random() - 0.5) * 0.01),
      currentMACD: (Math.random() - 0.5) * 100,
      currentRSI7: 30 + Math.random() * 40,
      currentRSI14: 30 + Math.random() * 40,
      fundingRate: (Math.random() - 0.5) * 0.001,
      openInterest: 1000000 + Math.random() * 500000,
      intradaySeries: {
        midPrices: Array(10).fill(0).map(() => currentPrice * (1 + (Math.random() - 0.5) * 0.01)),
        ema20: Array(10).fill(0).map(() => currentPrice * (1 + (Math.random() - 0.5) * 0.01)),
        macd: Array(10).fill(0).map(() => (Math.random() - 0.5) * 50),
        rsi7: Array(10).fill(0).map(() => 30 + Math.random() * 40),
        rsi14: Array(10).fill(0).map(() => 30 + Math.random() * 40)
      },
      h4Context: {
        ema20: currentPrice * (1 + (Math.random() - 0.5) * 0.02),
        ema50: currentPrice * (1 + (Math.random() - 0.5) * 0.03),
        atr3: currentPrice * 0.02,
        atr14: currentPrice * 0.02,
        volume: 1000000 + Math.random() * 500000,
        avgVolume: 1000000 + Math.random() * 500000,
        macd: Array(10).fill(0).map(() => (Math.random() - 0.5) * 50),
        rsi14: Array(10).fill(0).map(() => 30 + Math.random() * 40)
      }
    };
  }

  /**
   * Get base price for symbol
   * @param {string} symbol - Trading symbol
   * @returns {number} Base price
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
   * Format symbol data for the state payload
   * @param {string} symbol - Trading symbol
   * @param {Object} data - Symbol data
   * @returns {Promise<string>} Formatted symbol data
   */
  async formatSymbolData(symbol, data) {
    let formatted = `ALL ${symbol} DATA\n`;
    formatted += `current_price = ${data.currentPrice.toFixed(2)}, current_ema20 = ${data.currentEMA20.toFixed(2)}, current_macd = ${data.currentMACD.toFixed(2)}, current_rsi (7 period) = ${data.currentRSI7.toFixed(1)}\n`;
    formatted += `... (OI / funding)\n`;
    
    formatted += `Intraday series (1-hour intervals, oldest → latest):\n`;
    formatted += `Mid prices: [${data.intradaySeries.midPrices.map(p => p.toFixed(2)).join(', ')}]\n`;
    formatted += `EMA indicators (20-period): [${data.intradaySeries.ema20.map(p => p.toFixed(2)).join(', ')}]\n`;
    formatted += `MACD indicators: [${data.intradaySeries.macd.map(p => p.toFixed(2)).join(', ')}]\n`;
    formatted += `RSI indicators (7-Period): [${data.intradaySeries.rsi7.map(p => p.toFixed(1)).join(', ')}]\n`;
    formatted += `RSI indicators (14-Period): [${data.intradaySeries.rsi14.map(p => p.toFixed(1)).join(', ')}]\n\n`;
    
    formatted += `Confirmation context (4-hour timeframe):\n`;
    formatted += `20-Period EMA: ${(data.h4Context.ema20 || 0).toFixed(2)} vs. 50-Period EMA: ${(data.h4Context.ema50 || 0).toFixed(2)}\n`;
    formatted += `3-Period ATR: ${(data.h4Context.atr3 || 0).toFixed(2)} vs. 14-Period ATR: ${(data.h4Context.atr14 || 0).toFixed(2)}\n`;
    formatted += `Current Volume: ${(data.h4Context.volume || 0).toFixed(0)} vs. Average Volume: ${(data.h4Context.avgVolume || 0).toFixed(0)}\n`;
    formatted += `MACD indicators: [${(data.h4Context.macd || []).map(p => (p || 0).toFixed(2)).join(', ')}]\n`;
    formatted += `RSI indicators (14-Period): [${(data.h4Context.rsi14 || []).map(p => (p || 0).toFixed(1)).join(', ')}]\n\n`;
    
    formatted += `Confirmation context (1-day timeframe):\n`;
    formatted += `20-Period EMA: ${(data.d1Context.ema20 || 0).toFixed(2)} vs. 50-Period EMA: ${(data.d1Context.ema50 || 0).toFixed(2)}\n`;
    formatted += `3-Period ATR: ${(data.d1Context.atr3 || 0).toFixed(2)} vs. 14-Period ATR: ${(data.d1Context.atr14 || 0).toFixed(2)}\n`;
    formatted += `Current Volume: ${(data.d1Context.volume || 0).toFixed(0)} vs. Average Volume: ${(data.d1Context.avgVolume || 0).toFixed(0)}\n`;
    formatted += `MACD indicators: [${(data.d1Context.macd || []).map(p => (p || 0).toFixed(2)).join(', ')}]\n`;
    formatted += `RSI indicators (14-Period): [${(data.d1Context.rsi14 || []).map(p => (p || 0).toFixed(1)).join(', ')}]\n\n`;
    
    return formatted;
  }

  /**
   * Calculate Sharpe ratio
   * @param {Object} accountInfo - Account information
   * @param {Array} positions - Array of positions
   * @returns {number} Sharpe ratio
   */
  calculateSharpeRatio(accountInfo, positions) {
    // Simplified Sharpe ratio calculation
    // In a real implementation, this would use historical returns
    const totalPnL = accountInfo.totalPnL || 0;
    const accountValue = accountInfo.accountValue || 1;
    const returnRate = totalPnL / accountValue;
    
    // Mock volatility calculation
    const volatility = 0.02; // 2% daily volatility assumption
    
    return volatility > 0 ? returnRate / volatility : 0;
  }
}