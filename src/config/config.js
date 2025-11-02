import dotenv from 'dotenv';
import { logger } from '../utils/logger.js';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const envPath = join(__dirname, '../../.env');

dotenv.config({ path: envPath });

export function loadConfig() {
  const config = {
    // DeepSeek AI Configuration
    DEEPSEEK_API_KEY: process.env.DEEPSEEK_API_KEY,
    DEEPSEEK_BASE_URL: process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com',
    DEEPSEEK_MODEL: process.env.DEEPSEEK_MODEL || 'deepseek-chat',
    DEEPSEEK_TEMPERATURE: parseFloat(process.env.DEEPSEEK_TEMPERATURE) || 0.2,
    DEEPSEEK_MAX_TOKENS: parseInt(process.env.DEEPSEEK_MAX_TOKENS) || 15000,

    // Asterdex API Configuration (Primary)
    ASTERDEX_API_KEY: process.env.ASTERDEX_API_KEY,
    ASTERDEX_API_SECRET: process.env.ASTERDEX_API_SECRET,
    ASTERDEX_BASE_URL: process.env.ASTERDEX_BASE_URL || 'https://fapi.asterdex.com',
    
    // MEXC API Configuration (Fallback)
    MEXC_API_KEY: process.env.MEXC_API_KEY,
    MEXC_API_SECRET: process.env.MEXC_API_SECRET,
    MEXC_BASE_URL: process.env.MEXC_BASE_URL || 'https://api.mexc.com',
    
    // Legacy Exchange Configuration (for backward compatibility)
    EXCHANGE_API_KEY: process.env.EXCHANGE_API_KEY,
    EXCHANGE_SECRET_KEY: process.env.EXCHANGE_SECRET_KEY,
    EXCHANGE_BASE_URL: process.env.EXCHANGE_BASE_URL || 'https://fapi.binance.com',

    // Trading Configuration
    ACCOUNT_VALUE_USD: parseFloat(process.env.ACCOUNT_VALUE_USD) || 10000,
    MAX_ACCOUNT_RISK_PCT: parseFloat(process.env.MAX_ACCOUNT_RISK_PCT) || 2.0,
    PER_TRADE_RISK_PCT: parseFloat(process.env.PER_TRADE_RISK_PCT) || 0.5,
    DEFAULT_LEVERAGE: parseInt(process.env.DEFAULT_LEVERAGE) || 10,

    // Bot Configuration
    TRADING_ENABLED: process.env.TRADING_ENABLED || 'true',
    LOG_LEVEL: process.env.LOG_LEVEL || 'info',
    CYCLE_INTERVAL_MINUTES: parseInt(process.env.CYCLE_INTERVAL_MINUTES) || 3,

    // Database Configuration
    DB_HOST: process.env.DB_HOST || 'localhost',
    DB_PORT: process.env.DB_PORT || '5432',
    DB_NAME: process.env.DB_NAME || 'trading_bot',
    DB_USER: process.env.DB_USER || 'postgres',
    DB_PASSWORD: process.env.DB_PASSWORD || ''
  };

  validateConfig(config);
  logger.info('Configuration loaded successfully');
  return config;
}

function validateConfig(config) {
  const required = [
    'DEEPSEEK_API_KEY',
    'ASTERDEX_API_KEY',
    'ASTERDEX_API_SECRET'
  ];

  const missing = required.filter(key => !config[key]);
  
  if (missing.length > 0) {
    throw new Error(`Missing required configuration: ${missing.join(', ')}`);
  }

  // Validate numeric values
  if (config.ACCOUNT_VALUE_USD <= 0) {
    throw new Error('ACCOUNT_VALUE_USD must be positive');
  }

  if (config.MAX_ACCOUNT_RISK_PCT <= 0 || config.MAX_ACCOUNT_RISK_PCT > 50) {
    throw new Error('MAX_ACCOUNT_RISK_PCT must be between 0 and 50');
  }

  if (config.PER_TRADE_RISK_PCT <= 0 || config.PER_TRADE_RISK_PCT > 50) {
    throw new Error('PER_TRADE_RISK_PCT must be between 0 and 50');
  }

  if (config.DEFAULT_LEVERAGE < 1 || config.DEFAULT_LEVERAGE > 25) {
    throw new Error('DEFAULT_LEVERAGE must be between 1 and 25');
  }

  logger.info('Configuration validation passed');
}
