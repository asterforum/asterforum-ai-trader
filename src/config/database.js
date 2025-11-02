/**
 * Database Configuration
 * PostgreSQL configuration for rolling window storage
 */

export const DATABASE_CONFIG = {
  // Connection settings
  host: process.env.DB_HOST || 'localhost',
  port: parseInt(process.env.DB_PORT) || 5432,
  database: process.env.DB_NAME || 'trading_bot',
  user: process.env.DB_USER || 'postgres',
  password: process.env.DB_PASSWORD || '',
  
  // Connection pool settings
  max: 20,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 2000,
  
  // API settings
  apiPort: parseInt(process.env.API_PORT) || 3000
};

/**
 * Validate database configuration
 * @returns {Object} Validation result
 */
export function validateDatabaseConfig() {
  const required = ['DB_PASSWORD'];
  const missing = required.filter(key => !process.env[key]);
  
  if (missing.length > 0) {
    return {
      isValid: false,
      missing: missing,
      message: `Missing required environment variables: ${missing.join(', ')}`
    };
  }
  
  return {
    isValid: true,
    message: 'Database configuration is valid'
  };
}








