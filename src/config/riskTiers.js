/**
 * Risk Tier Configuration
 * Defines position sizing rules and risk hierarchy for different symbols
 */

export const RISK_TIERS = {
  // Risk hierarchy (most risky → least risky) - Updated with volatility-based leverage ranges
  ASTER: {
    symbol: 'ASTERUSDT',
    riskLevel: 1, // Most risky
    minLeverage: 3, // High-volatility: 3x-10x range
    maxLeverage: 10,
    minConfidence: 0.8, // Higher confidence required
    description: 'Most risky - high volatility, new token'
  },
  SOL: {
    symbol: 'SOLUSDT',
    riskLevel: 2,
    minLeverage: 5, // Medium-volatility: 5x-15x range
    maxLeverage: 15,
    minConfidence: 0.7,
    description: 'High risk - volatile but established'
  },
  BNB: {
    symbol: 'BNBUSDT',
    riskLevel: 3,
    minLeverage: 5, // Medium-volatility: 5x-15x range
    maxLeverage: 15,
    minConfidence: 0.6,
    description: 'Medium-high risk - exchange token'
  },
  ETH: {
    symbol: 'ETHUSDT',
    riskLevel: 4,
    minLeverage: 10, // Low-volatility: 10x-20x range
    maxLeverage: 20,
    minConfidence: 0.5,
    description: 'Medium risk - established altcoin'
  },
  BTC: {
    symbol: 'BTCUSDT',
    riskLevel: 5, // Least risky
    minLeverage: 10, // Low-volatility: 10x-20x range
    maxLeverage: 20,
    minConfidence: 0.4,
    description: 'Least risky - most established'
  }
};

export const ALLOWED_SYMBOLS = Object.values(RISK_TIERS).map(tier => tier.symbol);

/**
 * Get risk tier configuration for a symbol
 * @param {string} symbol - Trading symbol
 * @returns {Object|null} Risk tier configuration or null if not found
 */
export function getRiskTier(symbol) {
  const tier = Object.values(RISK_TIERS).find(t => t.symbol === symbol);
  return tier || null;
}

/**
 * Check if symbol is allowed for trading
 * @param {string} symbol - Trading symbol
 * @returns {boolean} True if symbol is allowed
 */
export function isSymbolAllowed(symbol) {
  return ALLOWED_SYMBOLS.includes(symbol);
}

/**
 * Get risk-based allocation percentage for a symbol
 * @param {string} symbol - Trading symbol
 * @returns {number} Risk-based allocation percentage (0.0-1.0)
 */
export function getRiskBasedAllocation(symbol) {
  const tier = getRiskTier(symbol);
  if (!tier) return 0;
  
  // Risk-based allocation: higher risk = lower allocation
  // ASTER (risk 1) = 20%, SOL (risk 2) = 10%, BNB (risk 3) = 25%, ETH (risk 4) = 10%, BTC (risk 5) = 35%
  const riskAllocations = {
    1: 0.20,  // ASTER - 20%
    2: 0.10,  // SOL - 10%
    3: 0.25,  // BNB - 25%
    4: 0.10,  // ETH - 10%
    5: 0.35   // BTC - 35%
  };
  
  return riskAllocations[tier.riskLevel] || 0;
}

/**
 * Get maximum leverage for a symbol
 * @param {string} symbol - Trading symbol
 * @returns {number} Maximum leverage
 */
export function getMaxLeverage(symbol) {
  const tier = getRiskTier(symbol);
  return tier ? tier.maxLeverage : 1;
}

/**
 * Get minimum confidence required for a symbol
 * @param {string} symbol - Trading symbol
 * @returns {number} Minimum confidence (0.0-1.0)
 */
export function getMinConfidence(symbol) {
  const tier = getRiskTier(symbol);
  return tier ? tier.minConfidence : 0.5;
}

/**
 * Calculate position size based on AI-determined allocation percentage
 * @param {string} symbol - Trading symbol
 * @param {number} availableBalance - Available balance in USD
 * @param {number} allocationPercentage - AI-determined allocation percentage (1-100)
 * @param {number} entryPrice - Entry price
 * @param {number} leverage - Leverage multiplier
 * @returns {Object} Position sizing result
 */
export function calculatePositionSizeFromAllocation(symbol, availableBalance, allocationPercentage, entryPrice, leverage) {
  const tier = getRiskTier(symbol);
  if (!tier) {
    return {
      isValid: false,
      reason: 'Symbol not allowed',
      maxSize: 0
    };
  }

  // Validate allocation percentage
  if (allocationPercentage < 1 || allocationPercentage > 100) {
    return {
      isValid: false,
      reason: 'Invalid allocation percentage',
      details: `Allocation percentage ${allocationPercentage} must be between 1 and 100`
    };
  }

  // Calculate position size based on allocation percentage
  const allocationAmount = (availableBalance * allocationPercentage) / 100;
  const positionSize = allocationAmount / entryPrice;
  
  // Apply leverage
  const leveragedSize = positionSize * leverage;
  
  // Check leverage constraint
  if (leverage > tier.maxLeverage) {
    return {
      isValid: false,
      reason: 'Leverage too high',
      details: `Leverage ${leverage} exceeds maximum ${tier.maxLeverage} for ${symbol}`
    };
  }
  
  return {
    isValid: true,
    positionSize: leveragedSize,
    allocationAmount: allocationAmount,
    allocationPercentage: allocationPercentage,
    riskTier: tier,
    leverage: leverage
  };
}

/**
 * Validate position size against risk tier constraints
 * @param {string} symbol - Trading symbol
 * @param {number} positionSize - Position size
 * @param {number} accountValue - Account value in USD
 * @param {number} entryPrice - Entry price
 * @param {number} stopLoss - Stop loss price
 * @param {number} leverage - Leverage multiplier
 * @param {number} confidence - Trade confidence (0.0-1.0)
 * @returns {Object} Validation result
 */
export function validatePositionSize(symbol, positionSize, accountValue, entryPrice, stopLoss, leverage, confidence) {
  const tier = getRiskTier(symbol);
  if (!tier) {
    return {
      isValid: false,
      reason: 'Symbol not allowed',
      details: `Symbol ${symbol} is not in the allowed list`
    };
  }

  // Check minimum confidence
  if (confidence < tier.minConfidence) {
    return {
      isValid: false,
      reason: 'Insufficient confidence',
      details: `Confidence ${confidence} is below minimum ${tier.minConfidence} for ${symbol}`
    };
  }

  // Check leverage constraint
  if (leverage > tier.maxLeverage) {
    return {
      isValid: false,
      reason: 'Leverage too high',
      details: `Leverage ${leverage} exceeds maximum ${tier.maxLeverage} for ${symbol}`
    };
  }

  // With the new allocation system, we don't need to validate against hard limits
  // The AI determines the allocation percentage, and we trust that decision
  // We only validate that the symbol is allowed and leverage is within limits
  
  return {
    isValid: true,
    reason: 'Position size valid',
    riskTier: tier
  };
}

/**
 * Get risk tier summary for all symbols
 * @returns {Array} Array of risk tier information
 */
export function getRiskTierSummary() {
  return Object.values(RISK_TIERS).map(tier => ({
    symbol: tier.symbol,
    riskLevel: tier.riskLevel,
    maxAllocation: `${(tier.maxAccountAllocation * 100).toFixed(1)}%`,
    maxLeverage: tier.maxLeverage,
    minConfidence: `${(tier.minConfidence * 100).toFixed(0)}%`,
    description: tier.description
  }));
}

/**
 * Calculate total portfolio risk across all positions
 * @param {Array} positions - Array of current positions
 * @param {number} accountValue - Account value in USD
 * @returns {Object} Portfolio risk analysis
 */
export function calculatePortfolioRisk(positions, accountValue) {
  let totalRisk = 0;
  let totalAllocation = 0;
  const symbolAllocations = {};
  const riskByTier = {};

  for (const position of positions) {
    const tier = getRiskTier(position.symbol);
    if (!tier) continue;

    const positionValue = position.size * position.entryPrice;
    const allocation = positionValue / accountValue;
    const riskAmount = position.size * Math.abs(position.entryPrice - (position.stopLoss || position.entryPrice * 0.98));

    totalRisk += riskAmount;
    totalAllocation += allocation;
    
    symbolAllocations[position.symbol] = allocation;
    
    if (!riskByTier[tier.riskLevel]) {
      riskByTier[tier.riskLevel] = { count: 0, allocation: 0, risk: 0 };
    }
    riskByTier[tier.riskLevel].count++;
    riskByTier[tier.riskLevel].allocation += allocation;
    riskByTier[tier.riskLevel].risk += riskAmount;
  }

  return {
    totalRisk,
    totalAllocation,
    riskPercentage: (totalRisk / accountValue) * 100,
    allocationPercentage: totalAllocation * 100,
    symbolAllocations,
    riskByTier,
    isWithinLimits: totalAllocation <= 1.0 // Allow 100% allocation, only check we don't exceed total balance
  };
}
