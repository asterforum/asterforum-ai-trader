/**
 * Redaction Utility
 * Removes secrets (API keys, tokens, signatures) from strings and objects
 */

import { logger } from './logger.js';

// Common secret patterns to redact
const SECRET_PATTERNS = [
  // API Keys
  /api[_-]?key["\s]*[:=]["\s]*([a-zA-Z0-9_-]{20,})/gi,
  /api[_-]?secret["\s]*[:=]["\s]*([a-zA-Z0-9_-]{20,})/gi,
  /secret[_-]?key["\s]*[:=]["\s]*([a-zA-Z0-9_-]{20,})/gi,
  /access[_-]?token["\s]*[:=]["\s]*([a-zA-Z0-9_-]{20,})/gi,
  /bearer[_-]?token["\s]*[:=]["\s]*([a-zA-Z0-9_-]{20,})/gi,
  
  // Common API key formats
  /[a-zA-Z0-9]{32,}/g, // 32+ character alphanumeric strings
  /sk-[a-zA-Z0-9]{20,}/gi, // OpenAI-style keys
  /pk_[a-zA-Z0-9]{20,}/gi, // Stripe-style keys
  /[a-zA-Z0-9]{40,}/g, // 40+ character strings (likely hashes/keys)
  
  // JWT tokens
  /eyJ[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+/g,
  
  // Authorization headers
  /authorization["\s]*[:=]["\s]*[a-zA-Z0-9_-]{20,}/gi,
  /x-api-key["\s]*[:=]["\s]*[a-zA-Z0-9_-]{20,}/gi,
  /x-auth-token["\s]*[:=]["\s]*[a-zA-Z0-9_-]{20,}/gi,
  
  // Database credentials
  /password["\s]*[:=]["\s]*[^"\s,}]+/gi,
  /pwd["\s]*[:=]["\s]*[^"\s,}]+/gi,
  
  // URLs with credentials
  /https?:\/\/[^:]+:[^@]+@[^\s"']+/gi,
  
  // Private keys
  /-----BEGIN [A-Z ]+-----[a-zA-Z0-9+/=\s]+-----END [A-Z ]+-----/g,
  
  // Common secret field names
  /"(?:password|passwd|pwd|secret|key|token|auth|credential)"\s*:\s*"[^"]*"/gi,
  /'(?:password|passwd|pwd|secret|key|token|auth|credential)'\s*:\s*'[^']*'/gi,
];

// Fields that commonly contain secrets
const SECRET_FIELDS = [
  'api_key', 'apiKey', 'api_key', 'api_secret', 'apiSecret', 'api_secret',
  'secret_key', 'secretKey', 'secret_key', 'access_token', 'accessToken',
  'access_token', 'bearer_token', 'bearerToken', 'bearer_token',
  'password', 'passwd', 'pwd', 'auth', 'credential', 'credentials',
  'private_key', 'privateKey', 'private_key', 'signature', 'sign',
  'x-api-key', 'x-auth-token', 'authorization'
];

/**
 * Redact secrets from a string
 * @param {string} text - Text to redact
 * @returns {string} Redacted text
 */
export function redactSecretsString(text) {
  if (!text || typeof text !== 'string') {
    return text;
  }
  
  let redacted = text;
  
  try {
    // Apply pattern-based redaction
    SECRET_PATTERNS.forEach(pattern => {
      redacted = redacted.replace(pattern, (match, ...groups) => {
        // If pattern has capture groups, redact the captured part
        if (groups.length > 0 && groups[0]) {
          return match.replace(groups[0], '[REDACTED]');
        }
        // Otherwise, redact the entire match
        return '[REDACTED]';
      });
    });
    
    // Additional cleanup for common patterns
    redacted = redacted
      .replace(/[a-zA-Z0-9]{32,}/g, '[REDACTED]') // Long alphanumeric strings
      .replace(/[a-zA-Z0-9]{40,}/g, '[REDACTED]') // Very long strings
      .replace(/sk-[a-zA-Z0-9]{20,}/gi, '[REDACTED]') // OpenAI keys
      .replace(/pk_[a-zA-Z0-9]{20,}/gi, '[REDACTED]') // Stripe keys
      .replace(/eyJ[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+/g, '[REDACTED]'); // JWT tokens
    
    return redacted;
  } catch (error) {
    logger.error('Error redacting secrets:', error);
    return '[REDACTION_ERROR]';
  }
}

/**
 * Redact secrets from an object (recursively)
 * @param {Object} obj - Object to redact
 * @returns {Object} Redacted object
 */
export function redactSecretsFromObject(obj) {
  if (!obj || typeof obj !== 'object') {
    return obj;
  }
  
  if (Array.isArray(obj)) {
    return obj.map(item => redactSecretsFromObject(item));
  }
  
  const redacted = {};
  
  for (const [key, value] of Object.entries(obj)) {
    const lowerKey = key.toLowerCase();
    
    // Check if this field commonly contains secrets
    if (SECRET_FIELDS.some(field => lowerKey.includes(field.toLowerCase()))) {
      redacted[key] = '[REDACTED]';
    } else if (typeof value === 'string') {
      redacted[key] = redactSecrets(value);
    } else if (typeof value === 'object' && value !== null) {
      redacted[key] = redactSecretsFromObject(value);
    } else {
      redacted[key] = value;
    }
  }
  
  return redacted;
}

/**
 * Redact secrets from any data type
 * @param {*} data - Data to redact
 * @returns {*} Redacted data
 */
export function redactSecrets(data) {
  if (typeof data === 'string') {
    return redactSecretsString(data);
  } else if (typeof data === 'object' && data !== null) {
    return redactSecretsFromObject(data);
  } else {
    return data;
  }
}

/**
 * Check if a string contains potential secrets
 * @param {string} text - Text to check
 * @returns {boolean} True if secrets detected
 */
export function containsSecrets(text) {
  if (!text || typeof text !== 'string') {
    return false;
  }
  
  return SECRET_PATTERNS.some(pattern => pattern.test(text));
}

/**
 * Get redaction statistics
 * @param {string} original - Original text
 * @param {string} redacted - Redacted text
 * @returns {Object} Redaction stats
 */
export function getRedactionStats(original, redacted) {
  if (!original || !redacted) {
    return { redacted: false, redactionCount: 0 };
  }
  
  const redactionCount = (redacted.match(/\[REDACTED\]/g) || []).length;
  const isRedacted = redactionCount > 0;
  
  return {
    redacted: isRedacted,
    redactionCount,
    originalLength: original.length,
    redactedLength: redacted.length
  };
}