import WebSocket from 'ws';
import { logger } from '../utils/logger.js';

const WS_URL = 'wss://fstream.asterdex.com/stream';
const SYMBOLS = ['btcusdt', 'ethusdt', 'solusdt', 'bnbusdt', 'asterusdt'];

class PriceService {
  constructor() {
    this.ws = null;
    this.prices = {};
    this.connected = false;
    this.reconnectTimeout = null;
    this.reconnectAttempts = 0;
    this.pingInterval = null;
    this.isConnecting = false;
  }

  start() {
    if (this.isConnecting || (this.ws && (this.ws.readyState === WebSocket.CONNECTING || this.ws.readyState === WebSocket.OPEN))) {
      return;
    }

    this.connect();
  }

  connect() {
    if (this.isConnecting) {
      return;
    }

    this.isConnecting = true;

    try {
      this.ws = new WebSocket(WS_URL);

      this.ws.on('open', () => {
        this.connected = true;
        this.isConnecting = false;
        this.reconnectAttempts = 0;

        const subscribeMessage = {
          method: 'SUBSCRIBE',
          params: SYMBOLS.map(symbol => `${symbol}@ticker`),
          id: 1
        };

        this.ws.send(JSON.stringify(subscribeMessage));

        // Set up ping interval
        this.pingInterval = setInterval(() => {
          if (this.ws && this.ws.readyState === WebSocket.OPEN) {
            // Server handles ping/pong automatically
          }
        }, 60000);
      });

      this.ws.on('message', (data) => {
        try {
          const message = JSON.parse(data.toString());

          if (message.id !== undefined && message.result !== undefined) {
            return;
          }

          // Handle combined stream wrapper
          if (message.stream && message.data) {
            this.handleTickerUpdate(message.data);
          }
          // Handle direct ticker update
          else if (message.e === '24hrTicker') {
            this.handleTickerUpdate(message);
          }
        } catch (error) {
          logger.error('[Price Service] Error parsing message:', error);
        }
      });

      this.ws.on('error', (error) => {
        logger.error('[Price Service] WebSocket error:', error);
        this.connected = false;
        this.isConnecting = false;
      });

      this.ws.on('close', () => {
        this.connected = false;
        this.isConnecting = false;

        // Clear ping interval
        if (this.pingInterval) {
          clearInterval(this.pingInterval);
          this.pingInterval = null;
        }

        // Attempt to reconnect with backoff
        this.scheduleReconnect();
      });
    } catch (error) {
      logger.error('[Price Service] Connection error:', error);
      this.isConnecting = false;
      this.scheduleReconnect();
    }
  }

  scheduleReconnect() {
    if (this.reconnectTimeout) {
      clearTimeout(this.reconnectTimeout);
    }

    const delay = Math.min(1000 * Math.pow(2, this.reconnectAttempts), 30000);
    this.reconnectAttempts++;

    logger.info(`[Price Service] Reconnecting in ${delay}ms (attempt ${this.reconnectAttempts})`);

    this.reconnectTimeout = setTimeout(() => {
      this.reconnectTimeout = null;
      this.connect();
    }, delay);
  }

  handleTickerUpdate(tickerData) {
    if (!tickerData || !tickerData.s) return;

    const symbol = tickerData.s.toUpperCase();
    const price = parseFloat(tickerData.c || 0);
    const changePercent = parseFloat(tickerData.P || 0);
    const change = parseFloat(tickerData.p || 0);

    if (price > 0) {
      this.prices[symbol] = {
        price,
        changePercent,
        change,
        lastUpdate: Date.now()
      };
    }
  }

  getAllPrices() {
    return { ...this.prices };
  }

  getPrice(symbol) {
    return this.prices[symbol.toUpperCase()] || null;
  }

  isConnected() {
    return this.connected;
  }

  stop() {
    if (this.reconnectTimeout) {
      clearTimeout(this.reconnectTimeout);
      this.reconnectTimeout = null;
    }

    if (this.pingInterval) {
      clearInterval(this.pingInterval);
      this.pingInterval = null;
    }

    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }

    this.connected = false;
    this.isConnecting = false;
    logger.info('[Price Service] Stopped');
  }
}

const priceService = new PriceService();
export default priceService;

