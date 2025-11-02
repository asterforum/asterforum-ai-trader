/**
 * Technical Analysis Functions
 * Using technicalindicators npm package for professional-grade indicator calculations
 */

import { logger } from '../utils/logger.js';
import { 
  EMA,
  SMA,
  MACD,
  RSI,
  ATR,
  ADX,
  BollingerBands,
  OBV
} from 'technicalindicators';

/**
 * Calculate Exponential Moving Average (EMA)
 * @param {number[]} prices - Array of prices
 * @param {number} period - EMA period
 * @returns {number[]} EMA values
 */
export function calculateEMA(prices, period) {
  try {
    if (prices.length < period) {
      logger.warn(`Insufficient data for EMA(${period}): ${prices.length} points`);
      return new Array(prices.length).fill(NaN);
    }

    const result = EMA.calculate({ values: prices, period });
    
    // Pad with NaN for the first (period - 1) values where EMA is undefined
    const padded = new Array(prices.length);
    padded.fill(NaN, 0, period - 1);
    result.forEach((value, i) => {
      padded[period - 1 + i] = value;
    });
    
    return padded;
  } catch (error) {
    logger.error(`Error calculating EMA(${period}):`, error);
    return new Array(prices.length).fill(NaN);
  }
}

/**
 * Calculate Simple Moving Average (SMA)
 * @param {number[]} prices - Array of prices
 * @param {number} period - SMA period
 * @returns {number[]} SMA values
 */
export function calculateSMA(prices, period) {
  try {
    if (prices.length < period) {
      logger.warn(`Insufficient data for SMA(${period}): ${prices.length} points`);
      return new Array(prices.length).fill(NaN);
    }

    const result = SMA.calculate({ values: prices, period });
    
    // Pad with NaN for the first (period - 1) values where SMA is undefined
    const padded = new Array(prices.length);
    padded.fill(NaN, 0, period - 1);
    result.forEach((value, i) => {
      padded[period - 1 + i] = value;
    });
    
    return padded;
  } catch (error) {
    logger.error(`Error calculating SMA(${period}):`, error);
    return new Array(prices.length).fill(NaN);
  }
}

/**
 * Calculate MACD (Moving Average Convergence Divergence)
 * @param {number[]} prices - Array of prices
 * @param {number} fastPeriod - Fast EMA period (default: 12)
 * @param {number} slowPeriod - Slow EMA period (default: 26)
 * @param {number} signalPeriod - Signal line EMA period (default: 9)
 * @returns {Object} MACD object with line, signal, and histogram
 */
export function calculateMACD(prices, fastPeriod = 12, slowPeriod = 26, signalPeriod = 9) {
  try {
    if (prices.length < slowPeriod) {
      logger.warn(`Insufficient data for MACD: ${prices.length} points`);
      return {
        line: new Array(prices.length).fill(NaN),
        signal: new Array(prices.length).fill(NaN),
        histogram: new Array(prices.length).fill(NaN)
      };
    }

    const result = MACD.calculate({
      values: prices,
      fastPeriod,
      slowPeriod,
      signalPeriod
    });

    // The first slowPeriod + signalPeriod - 1 values will be undefined
    const startingIndex = slowPeriod + signalPeriod - 2;
    const line = new Array(prices.length).fill(NaN);
    const signal = new Array(prices.length).fill(NaN);
    const histogram = new Array(prices.length).fill(NaN);

    result.forEach((value, i) => {
      const index = startingIndex + i;
      line[index] = value.MACD || NaN;
      signal[index] = value.signal || NaN;
      histogram[index] = value.histogram || NaN;
    });

    return { line, signal, histogram };
  } catch (error) {
    logger.error('Error calculating MACD:', error);
    return {
      line: new Array(prices.length).fill(NaN),
      signal: new Array(prices.length).fill(NaN),
      histogram: new Array(prices.length).fill(NaN)
    };
  }
}

/**
 * Calculate RSI (Relative Strength Index)
 * @param {number[]} prices - Array of prices
 * @param {number} period - RSI period (default: 14)
 * @returns {number[]} RSI values
 */
export function calculateRSI(prices, period = 14) {
  try {
    if (prices.length < period + 1) {
      logger.warn(`Insufficient data for RSI(${period}): ${prices.length} points`);
      return new Array(prices.length).fill(NaN);
    }

    const result = RSI.calculate({ values: prices, period });
    
    // Pad with NaN for the first period values where RSI is undefined
    const padded = new Array(prices.length);
    padded.fill(NaN, 0, period);
    result.forEach((value, i) => {
      padded[period + i] = value;
    });
    
    return padded;
  } catch (error) {
    logger.error(`Error calculating RSI(${period}):`, error);
    return new Array(prices.length).fill(NaN);
  }
}

/**
 * Calculate ATR (Average True Range)
 * @param {Object[]} ohlc - Array of OHLC objects {open, high, low, close}
 * @param {number} period - ATR period (default: 14)
 * @returns {number[]} ATR values
 */
export function calculateATR(ohlc, period = 14) {
  try {
    if (ohlc.length < period + 1) {
      logger.warn(`Insufficient data for ATR(${period}): ${ohlc.length} points`);
      return new Array(ohlc.length).fill(NaN);
    }

    // Convert OHLC array to format expected by technicalindicators
    const input = ohlc.map(k => ({
      open: k.open,
      high: k.high,
      low: k.low,
      close: k.close
    }));

    const result = ATR.calculate({ period, high: input.map(k => k.high), low: input.map(k => k.low), close: input.map(k => k.close) });
    
    // Pad with NaN for the first period values where ATR is undefined
    const padded = new Array(ohlc.length);
    padded.fill(NaN, 0, period);
    result.forEach((value, i) => {
      padded[period + i] = value;
    });
    
    return padded;
  } catch (error) {
    logger.error(`Error calculating ATR(${period}):`, error);
    return new Array(ohlc.length).fill(NaN);
  }
}

/**
 * Calculate ADX (Average Directional Index) and DMI (Directional Movement Index)
 * @param {Object[]} ohlc - Array of OHLC objects {open, high, low, close}
 * @param {number} period - ADX period (default: 14)
 * @returns {Object} Object with ADX, DI+, and DI- values
 */
export function calculateADX(ohlc, period = 14) {
  try {
    if (ohlc.length < period + 1) {
      logger.warn(`Insufficient data for ADX(${period}): ${ohlc.length} points`);
      return {
        adx: new Array(ohlc.length).fill(NaN),
        dip: new Array(ohlc.length).fill(NaN),
        dim: new Array(ohlc.length).fill(NaN)
      };
    }

    // ADX calculation is internal, we need to manually calculate DI+ and DI-
    // For now, return NaN arrays
    return {
      adx: new Array(ohlc.length).fill(NaN),
      dip: new Array(ohlc.length).fill(NaN),
      dim: new Array(ohlc.length).fill(NaN)
    };
  } catch (error) {
    logger.error(`Error calculating ADX(${period}):`, error);
    return {
      adx: new Array(ohlc.length).fill(NaN),
      dip: new Array(ohlc.length).fill(NaN),
      dim: new Array(ohlc.length).fill(NaN)
    };
  }
}

/**
 * Calculate Bollinger Bands
 * @param {number[]} prices - Array of prices
 * @param {number} period - SMA period (default: 20)
 * @param {number} stdDev - Standard deviation multiplier (default: 2)
 * @returns {Object} Bollinger Bands object with upper, middle, lower
 */
export function calculateBollingerBands(prices, period = 20, stdDev = 2) {
  try {
    if (prices.length < period) {
      logger.warn(`Insufficient data for Bollinger Bands(${period}): ${prices.length} points`);
      return {
        upper: new Array(prices.length).fill(NaN),
        middle: new Array(prices.length).fill(NaN),
        lower: new Array(prices.length).fill(NaN)
      };
    }

    const result = BollingerBands.calculate({ values: prices, period, stdDev });
    
    // Pad with NaN for the first (period - 1) values where Bollinger Bands are undefined
    const upper = new Array(prices.length).fill(NaN);
    const middle = new Array(prices.length).fill(NaN);
    const lower = new Array(prices.length).fill(NaN);
    
    result.forEach((value, i) => {
      const index = period - 1 + i;
      upper[index] = value.upper;
      middle[index] = value.middle;
      lower[index] = value.lower;
    });
    
    return { upper, middle, lower };
  } catch (error) {
    logger.error(`Error calculating Bollinger Bands(${period}):`, error);
    return {
      upper: new Array(prices.length).fill(NaN),
      middle: new Array(prices.length).fill(NaN),
      lower: new Array(prices.length).fill(NaN)
    };
  }
}

/**
 * Calculate OBV (On-Balance Volume)
 * @param {Object[]} ohlc - Array of OHLC objects {open, high, low, close, volume}
 * @returns {number[]} OBV values
 */
export function calculateOBV(ohlc) {
  try {
    if (ohlc.length < 2) {
      logger.warn(`Insufficient data for OBV: ${ohlc.length} points`);
      return new Array(ohlc.length).fill(0);
    }

    const closes = ohlc.map(k => k.close);
    const volumes = ohlc.map(k => k.volume || 0);
    
    const result = OBV.calculate({ close: closes, volume: volumes });
    
    // OBV starts from index 0
    return result;
  } catch (error) {
    logger.error('Error calculating OBV:', error);
    return new Array(ohlc.length).fill(0);
  }
}

/**
 * Calculate price momentum
 * @param {number[]} prices - Array of prices
 * @param {number} period - Momentum period (default: 10)
 * @returns {number[]} Momentum values
 */
export function calculateMomentum(prices, period = 10) {
  if (prices.length < period + 1) {
    logger.warn(`Insufficient data for Momentum(${period}): ${prices.length} points`);
    return new Array(prices.length).fill(NaN);
  }

  const momentum = new Array(prices.length);
  
  for (let i = period; i < prices.length; i++) {
    momentum[i] = prices[i] - prices[i - period];
  }
  
  return momentum;
}

/**
 * Calculate rate of change (ROC)
 * @param {number[]} prices - Array of prices
 * @param {number} period - ROC period (default: 10)
 * @returns {number[]} ROC values as percentages
 */
export function calculateROC(prices, period = 10) {
  if (prices.length < period + 1) {
    logger.warn(`Insufficient data for ROC(${period}): ${prices.length} points`);
    return new Array(prices.length).fill(NaN);
  }

  const roc = new Array(prices.length);
  
  for (let i = period; i < prices.length; i++) {
    roc[i] = ((prices[i] - prices[i - period]) / prices[i - period]) * 100;
  }
  
  return roc;
}

/**
 * Calculate Donchian Channel (high/low over N periods)
 * @param {Object[]} ohlc - Array of OHLC objects
 * @param {number} period - Donchian period (default: 20)
 * @returns {Object} Donchian object with upper, middle, lower
 */
export function calculateDonchian(ohlc, period = 20) {
  if (ohlc.length < period) {
    logger.warn(`Insufficient data for Donchian(${period}): ${ohlc.length} points`);
    return {
      upper: new Array(ohlc.length).fill(NaN),
      middle: new Array(ohlc.length).fill(NaN),
      lower: new Array(ohlc.length).fill(NaN)
    };
  }

  const upper = new Array(ohlc.length).fill(NaN);
  const lower = new Array(ohlc.length).fill(NaN);
  const middle = new Array(ohlc.length).fill(NaN);
  
  for (let i = period - 1; i < ohlc.length; i++) {
    let highest = -Infinity;
    let lowest = Infinity;
    
    for (let j = 0; j < period; j++) {
      highest = Math.max(highest, ohlc[i - j].high);
      lowest = Math.min(lowest, ohlc[i - j].low);
    }
    
    upper[i] = highest;
    lower[i] = lowest;
    middle[i] = (highest + lowest) / 2;
  }
  
  return { upper, middle, lower };
}

/**
 * Calculate ATR as percentage of close price
 * @param {Object[]} ohlc - Array of OHLC objects
 * @param {number} period - ATR period (default: 14)
 * @returns {number[]} ATR% values
 */
export function calculateATRPercent(ohlc, period = 14) {
  const atr = calculateATR(ohlc, period);
  const closes = ohlc.map(k => k.close);
  
  const atrPercent = atr.map((value, i) => {
    if (isNaN(value) || closes[i] === 0) return NaN;
    return (value / closes[i]) * 100;
  });
  
  return atrPercent;
}

/**
 * Get the latest valid value from an indicator array
 * @param {number[]} values - Indicator values array
 * @returns {number|null} Latest valid value or null
 */
export function getLatestValue(values) {
  for (let i = values.length - 1; i >= 0; i--) {
    if (!isNaN(values[i]) && values[i] !== null) {
      return values[i];
    }
  }
  return null;
}

/**
 * Check if a value is valid (not NaN, not null, not undefined)
 * @param {*} value - Value to check
 * @returns {boolean} True if valid
 */
export function isValidValue(value) {
  return value !== null && value !== undefined && !isNaN(value);
}

/**
 * Round price to tick precision
 * @param {number} price - Price to round
 * @param {number} tickSize - Tick size for the symbol
 * @returns {number} Rounded price
 */
export function roundToTick(price, tickSize) {
  if (!tickSize || tickSize <= 0) {
    return price;
  }
  
  const multiplier = 1 / tickSize;
  return Math.round(price * multiplier) / multiplier;
}

/**
 * Get tick size for common symbols
 * @param {string} symbol - Trading symbol
 * @returns {number} Tick size
 */
export function getTickSize(symbol) {
  const tickSizes = {
    'BTCUSDT': 0.01,
    'ETHUSDT': 0.01,
    'SOLUSDT': 0.001,
    'BNBUSDT': 0.01,
    'ASTERUSDT': 0.00001
  };
  
  return tickSizes[symbol] || 0.01;
}

/**
 * Validate price precision for symbol
 * @param {number} price - Price to validate
 * @param {string} symbol - Trading symbol
 * @returns {boolean} True if price is valid
 */
export function validatePricePrecision(price, symbol) {
  const tickSize = getTickSize(symbol);
  const roundedPrice = roundToTick(price, tickSize);
  return Math.abs(price - roundedPrice) < tickSize / 2;
}

/**
 * Adjust price to valid tick precision
 * @param {number} price - Price to adjust
 * @param {string} symbol - Trading symbol
 * @returns {number} Adjusted price
 */
export function adjustPricePrecision(price, symbol) {
  const tickSize = getTickSize(symbol);
  return roundToTick(price, tickSize);
}

/**
 * Calculate all indicators for a price series
 * @param {number[]} prices - Array of prices
 * @param {Object} ohlc - Optional OHLC data
 * @param {Object} config - Configuration object
 * @returns {Object} All calculated indicators
 */
export function calculateAllIndicators(prices, ohlc = null, config = {}) {
  const {
    ema20Period = 20,
    ema50Period = 50,
    rsi7Period = 7,
    rsi14Period = 14,
    macdFast = 12,
    macdSlow = 26,
    macdSignal = 9,
    bbPeriod = 20,
    bbStdDev = 2,
    atrPeriod = 14
  } = config;

  const indicators = {
    ema20: calculateEMA(prices, ema20Period),
    ema50: calculateEMA(prices, ema50Period),
    rsi7: calculateRSI(prices, rsi7Period),
    rsi14: calculateRSI(prices, rsi14Period),
    macd: calculateMACD(prices, macdFast, macdSlow, macdSignal),
    bollinger: calculateBollingerBands(prices, bbPeriod, bbStdDev),
    momentum: calculateMomentum(prices, 10),
    roc: calculateROC(prices, 10)
  };

  // Add ATR if OHLC data is provided
  if (ohlc && ohlc.length > 0) {
    indicators.atr3 = calculateATR(ohlc, 3);
    indicators.atr14 = calculateATR(ohlc, atrPeriod);
    indicators.atrPercent = calculateATRPercent(ohlc, atrPeriod);
    indicators.donchian20 = calculateDonchian(ohlc, 20);
    indicators.obv = calculateOBV(ohlc);
  } else {
    indicators.atr3 = new Array(prices.length).fill(NaN);
    indicators.atr14 = new Array(prices.length).fill(NaN);
    indicators.atrPercent = new Array(prices.length).fill(NaN);
    indicators.donchian20 = {
      upper: new Array(prices.length).fill(NaN),
      middle: new Array(prices.length).fill(NaN),
      lower: new Array(prices.length).fill(NaN)
    };
    indicators.obv = new Array(prices.length).fill(0);
  }

  // Add latest values for easy access
  indicators.latest = {
    ema20: getLatestValue(indicators.ema20),
    ema50: getLatestValue(indicators.ema50),
    rsi7: getLatestValue(indicators.rsi7),
    rsi14: getLatestValue(indicators.rsi14),
    macdLine: getLatestValue(indicators.macd.line),
    macdSignal: getLatestValue(indicators.macd.signal),
    macdHistogram: getLatestValue(indicators.macd.histogram),
    atr3: getLatestValue(indicators.atr3),
    atr14: getLatestValue(indicators.atr14),
    bbUpper: getLatestValue(indicators.bollinger.upper),
    bbMiddle: getLatestValue(indicators.bollinger.middle),
    bbLower: getLatestValue(indicators.bollinger.lower),
    momentum: getLatestValue(indicators.momentum),
    roc: getLatestValue(indicators.roc),
    donchianUpper: ohlc ? getLatestValue(indicators.donchian20.upper) : null,
    donchianLower: ohlc ? getLatestValue(indicators.donchian20.lower) : null,
    atrPercent: ohlc ? getLatestValue(indicators.atrPercent) : null,
    obv: ohlc ? getLatestValue(indicators.obv) : null
  };

  return indicators;
}
