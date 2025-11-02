/**
 * MEXC API Client
 * Fallback client for market data, indicators, and other metrics not available on Asterdex
 */

import axios from 'axios';
import crypto from 'crypto';
import { logger } from '../utils/logger.js';

export class MEXCClient {
  constructor(config) {
    this.apiKey = config.MEXC_API_KEY;
    this.apiSecret = config.MEXC_API_SECRET;
    this.baseURL = config.MEXC_BASE_URL || 'https://api.mexc.com';
    this.recvWindow = 5000; // 5 seconds
    
    // Create axios instance
    this.client = axios.create({
      baseURL: this.baseURL,
      timeout: 10000,
      headers: {
        'Content-Type': 'application/json'
      }
    });
    
    logger.info(`MEXC client initialized: ${this.baseURL}`);
  }

  /**
   * Generate signature for authenticated requests
   * @param {Object} params - Request parameters
   * @param {string} method - HTTP method
   * @param {string} endpoint - API endpoint
   * @returns {Object} Signed parameters
   */
  generateSignature(params, method = 'GET', endpoint = '') {
    const timestamp = Date.now();
    
    // Add common parameters
    const signedParams = {
      ...params,
      timestamp: timestamp,
      recvWindow: this.recvWindow
    };
    
    // Create query string
    const queryString = Object.keys(signedParams)
      .sort()
      .map(key => `${key}=${encodeURIComponent(signedParams[key])}`)
      .join('&');
    
    // Generate signature
    const signature = crypto
      .createHmac('sha256', this.apiSecret)
      .update(queryString)
      .digest('hex');
    
    return {
      ...signedParams,
      signature: signature
    };
  }

  /**
   * Make authenticated request to MEXC API
   * @param {string} method - HTTP method
   * @param {string} endpoint - API endpoint
   * @param {Object} params - Request parameters
   * @returns {Promise<Object>} API response
   */
  async makeRequest(method, endpoint, params = {}) {
    try {
      const signedParams = this.generateSignature(params, method, endpoint);
      
      let response;
      if (method === 'GET') {
        response = await this.client.get(endpoint, { 
          params: signedParams,
          headers: {
            'X-MEXC-APIKEY': this.apiKey
          }
        });
      } else {
        response = await this.client.post(endpoint, signedParams, {
          headers: {
            'X-MEXC-APIKEY': this.apiKey
          }
        });
      }
      
      return response.data;
    } catch (error) {
      logger.error(`MEXC API error (${method} ${endpoint}):`, error.response?.data || error.message);
      throw error;
    }
  }

  /**
   * Make public request (no authentication required)
   * @param {string} endpoint - API endpoint
   * @param {Object} params - Request parameters
   * @returns {Promise<Object>} API response
   */
  async makePublicRequest(endpoint, params = {}) {
    try {
      const response = await this.client.get(endpoint, { params });
      return response.data;
    } catch (error) {
      logger.error(`MEXC public API error (${endpoint}):`, error.response?.data || error.message);
      throw error;
    }
  }

  /**
   * Get 24hr ticker price change statistics
   * @param {string} symbol - Trading symbol
   * @returns {Promise<Object>} Ticker data
   */
  async getTicker(symbol) {
    try {
      const response = await this.makePublicRequest('/api/v3/ticker/24hr', { symbol });
      
      return {
        symbol: response.symbol,
        priceChange: parseFloat(response.priceChange),
        priceChangePercent: parseFloat(response.priceChangePercent),
        weightedAvgPrice: parseFloat(response.weightedAvgPrice),
        prevClosePrice: parseFloat(response.prevClosePrice),
        lastPrice: parseFloat(response.lastPrice),
        lastQty: parseFloat(response.lastQty),
        bidPrice: parseFloat(response.bidPrice),
        askPrice: parseFloat(response.askPrice),
        openPrice: parseFloat(response.openPrice),
        highPrice: parseFloat(response.highPrice),
        lowPrice: parseFloat(response.lowPrice),
        volume: parseFloat(response.volume),
        quoteVolume: parseFloat(response.quoteVolume),
        openTime: response.openTime,
        closeTime: response.closeTime,
        count: response.count
      };
    } catch (error) {
      logger.error(`Failed to get MEXC ticker for ${symbol}:`, error);
      throw error;
    }
  }

  /**
   * Get kline/candlestick data
   * @param {string} symbol - Trading symbol
   * @param {string} interval - Kline interval (1m, 3m, 5m, 15m, 30m, 1h, 2h, 4h, 6h, 8h, 12h, 1d, 3d, 1w, 1M)
   * @param {number} limit - Number of klines to retrieve
   * @returns {Promise<Array>} Kline data
   */
  async getKlines(symbol, interval = '3m', limit = 100) {
    try {
      const params = {
        symbol: symbol,
        interval: interval,
        limit: limit
      };
      
      const response = await this.makePublicRequest('/api/v3/klines', params);
      
      return response.map(kline => ({
        openTime: kline[0],
        open: parseFloat(kline[1]),
        high: parseFloat(kline[2]),
        low: parseFloat(kline[3]),
        close: parseFloat(kline[4]),
        volume: parseFloat(kline[5]),
        closeTime: kline[6],
        quoteVolume: parseFloat(kline[7]),
        trades: kline[8],
        takerBuyBaseVolume: parseFloat(kline[9]),
        takerBuyQuoteVolume: parseFloat(kline[10])
      }));
    } catch (error) {
      logger.error(`Failed to get MEXC klines for ${symbol}:`, error);
      throw error;
    }
  }

  /**
   * Get order book
   * @param {string} symbol - Trading symbol
   * @param {number} limit - Number of orders (5, 10, 20, 50, 100, 500, 1000, 5000)
   * @returns {Promise<Object>} Order book data
   */
  async getOrderBook(symbol, limit = 100) {
    try {
      const params = {
        symbol: symbol,
        limit: limit
      };
      
      const response = await this.makePublicRequest('/api/v3/depth', params);
      
      return {
        lastUpdateId: response.lastUpdateId,
        bids: response.bids.map(bid => [parseFloat(bid[0]), parseFloat(bid[1])]),
        asks: response.asks.map(ask => [parseFloat(ask[0]), parseFloat(ask[1])])
      };
    } catch (error) {
      logger.error(`Failed to get MEXC order book for ${symbol}:`, error);
      throw error;
    }
  }

  /**
   * Get recent trades
   * @param {string} symbol - Trading symbol
   * @param {number} limit - Number of trades
   * @returns {Promise<Array>} Recent trades
   */
  async getRecentTrades(symbol, limit = 100) {
    try {
      const params = {
        symbol: symbol,
        limit: limit
      };
      
      const response = await this.makePublicRequest('/api/v3/trades', params);
      
      return response.map(trade => ({
        id: trade.id,
        price: parseFloat(trade.price),
        qty: parseFloat(trade.qty),
        quoteQty: parseFloat(trade.quoteQty),
        time: trade.time,
        isBuyerMaker: trade.isBuyerMaker
      }));
    } catch (error) {
      logger.error(`Failed to get MEXC recent trades for ${symbol}:`, error);
      throw error;
    }
  }

  /**
   * Get funding rate history
   * @param {string} symbol - Trading symbol
   * @param {number} limit - Number of records
   * @returns {Promise<Array>} Funding rate data
   */
  async getFundingRate(symbol, limit = 1) {
    try {
      const params = {
        symbol: symbol,
        limit: limit
      };
      
      const response = await this.makePublicRequest('/api/v3/fundingRate', params);
      
      return response.map(rate => ({
        symbol: rate.symbol,
        fundingTime: rate.fundingTime,
        fundingRate: parseFloat(rate.fundingRate)
      }));
    } catch (error) {
      logger.error(`Failed to get MEXC funding rate for ${symbol}:`, error);
      throw error;
    }
  }

  /**
   * Get open interest
   * @param {string} symbol - Trading symbol
   * @returns {Promise<Object>} Open interest data
   */
  async getOpenInterest(symbol) {
    try {
      const params = { symbol: symbol };
      const response = await this.makePublicRequest('/api/v3/openInterest', params);
      
      return {
        symbol: response.symbol,
        openInterest: parseFloat(response.openInterest),
        time: response.time
      };
    } catch (error) {
      logger.error(`Failed to get MEXC open interest for ${symbol}:`, error);
      throw error;
    }
  }

  /**
   * Get long/short ratio
   * @param {string} symbol - Trading symbol
   * @param {string} period - Period (5m, 15m, 30m, 1h, 2h, 4h, 6h, 12h, 1d)
   * @param {number} limit - Number of records
   * @returns {Promise<Array>} Long/short ratio data
   */
  async getLongShortRatio(symbol, period = '5m', limit = 30) {
    try {
      const params = {
        symbol: symbol,
        period: period,
        limit: limit
      };
      
      const response = await this.makePublicRequest('/api/v3/longShortRatio', params);
      
      return response.map(ratio => ({
        symbol: ratio.symbol,
        longShortRatio: parseFloat(ratio.longShortRatio),
        longAccount: parseFloat(ratio.longAccount),
        shortAccount: parseFloat(ratio.shortAccount),
        timestamp: ratio.timestamp
      }));
    } catch (error) {
      logger.error(`Failed to get MEXC long/short ratio for ${symbol}:`, error);
      throw error;
    }
  }

  /**
   * Get top trader long/short ratio
   * @param {string} symbol - Trading symbol
   * @param {string} period - Period (5m, 15m, 30m, 1h, 2h, 4h, 6h, 12h, 1d)
   * @param {number} limit - Number of records
   * @returns {Promise<Array>} Top trader long/short ratio data
   */
  async getTopTraderLongShortRatio(symbol, period = '5m', limit = 30) {
    try {
      const params = {
        symbol: symbol,
        period: period,
        limit: limit
      };
      
      const response = await this.makePublicRequest('/api/v3/topTraderLongShortRatio', params);
      
      return response.map(ratio => ({
        symbol: ratio.symbol,
        longShortRatio: parseFloat(ratio.longShortRatio),
        longAccount: parseFloat(ratio.longAccount),
        shortAccount: parseFloat(ratio.shortAccount),
        timestamp: ratio.timestamp
      }));
    } catch (error) {
      logger.error(`Failed to get MEXC top trader long/short ratio for ${symbol}:`, error);
      throw error;
    }
  }

  /**
   * Get global long/short ratio
   * @param {string} period - Period (5m, 15m, 30m, 1h, 2h, 4h, 6h, 12h, 1d)
   * @param {number} limit - Number of records
   * @returns {Promise<Array>} Global long/short ratio data
   */
  async getGlobalLongShortRatio(period = '5m', limit = 30) {
    try {
      const params = {
        period: period,
        limit: limit
      };
      
      const response = await this.makePublicRequest('/api/v3/globalLongShortRatio', params);
      
      return response.map(ratio => ({
        symbol: ratio.symbol,
        longShortRatio: parseFloat(ratio.longShortRatio),
        longAccount: parseFloat(ratio.longAccount),
        shortAccount: parseFloat(ratio.shortAccount),
        timestamp: ratio.timestamp
      }));
    } catch (error) {
      logger.error(`Failed to get MEXC global long/short ratio:`, error);
      throw error;
    }
  }

  /**
   * Get taker buy/sell volume
   * @param {string} symbol - Trading symbol
   * @param {string} period - Period (5m, 15m, 30m, 1h, 2h, 4h, 6h, 12h, 1d)
   * @param {number} limit - Number of records
   * @returns {Promise<Array>} Taker buy/sell volume data
   */
  async getTakerBuySellVolume(symbol, period = '5m', limit = 30) {
    try {
      const params = {
        symbol: symbol,
        period: period,
        limit: limit
      };
      
      const response = await this.makePublicRequest('/api/v3/takerBuySellVolume', params);
      
      return response.map(volume => ({
        symbol: volume.symbol,
        buyVol: parseFloat(volume.buyVol),
        sellVol: parseFloat(volume.sellVol),
        timestamp: volume.timestamp
      }));
    } catch (error) {
      logger.error(`Failed to get MEXC taker buy/sell volume for ${symbol}:`, error);
      throw error;
    }
  }

  /**
   * Get price change statistics
   * @param {string} symbol - Trading symbol (optional)
   * @returns {Promise<Array|Object>} Price change statistics
   */
  async getPriceChangeStats(symbol = null) {
    try {
      const params = symbol ? { symbol } : {};
      const response = await this.makePublicRequest('/api/v3/ticker/24hr', params);
      
      if (symbol) {
        return {
          symbol: response.symbol,
          priceChange: parseFloat(response.priceChange),
          priceChangePercent: parseFloat(response.priceChangePercent),
          weightedAvgPrice: parseFloat(response.weightedAvgPrice),
          prevClosePrice: parseFloat(response.prevClosePrice),
          lastPrice: parseFloat(response.lastPrice),
          lastQty: parseFloat(response.lastQty),
          bidPrice: parseFloat(response.bidPrice),
          askPrice: parseFloat(response.askPrice),
          openPrice: parseFloat(response.openPrice),
          highPrice: parseFloat(response.highPrice),
          lowPrice: parseFloat(response.lowPrice),
          volume: parseFloat(response.volume),
          quoteVolume: parseFloat(response.quoteVolume),
          openTime: response.openTime,
          closeTime: response.closeTime,
          count: response.count
        };
      }
      
      return response.map(ticker => ({
        symbol: ticker.symbol,
        priceChange: parseFloat(ticker.priceChange),
        priceChangePercent: parseFloat(ticker.priceChangePercent),
        weightedAvgPrice: parseFloat(ticker.weightedAvgPrice),
        prevClosePrice: parseFloat(ticker.prevClosePrice),
        lastPrice: parseFloat(ticker.lastPrice),
        lastQty: parseFloat(ticker.lastQty),
        bidPrice: parseFloat(ticker.bidPrice),
        askPrice: parseFloat(ticker.askPrice),
        openPrice: parseFloat(ticker.openPrice),
        highPrice: parseFloat(ticker.highPrice),
        lowPrice: parseFloat(ticker.lowPrice),
        volume: parseFloat(ticker.volume),
        quoteVolume: parseFloat(ticker.quoteVolume),
        openTime: ticker.openTime,
        closeTime: ticker.closeTime,
        count: ticker.count
      }));
    } catch (error) {
      logger.error(`Failed to get MEXC price change stats for ${symbol || 'all'}:`, error);
      throw error;
    }
  }

  /**
   * Test connectivity
   * @returns {Promise<boolean>} True if connected
   */
  async testConnection() {
    try {
      await this.makePublicRequest('/api/v3/ping');
      logger.info('MEXC connection test successful');
      return true;
    } catch (error) {
      logger.error('MEXC connection test failed:', error);
      return false;
    }
  }

  /**
   * Get server time
   * @returns {Promise<number>} Server timestamp
   */
  async getServerTime() {
    try {
      const response = await this.makePublicRequest('/api/v3/time');
      return response.serverTime;
    } catch (error) {
      logger.error('Failed to get MEXC server time:', error);
      throw error;
    }
  }
}

