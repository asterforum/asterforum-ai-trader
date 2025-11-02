/**
 * Database Setup Script
 * Creates the required PostgreSQL database and tables
 */

import pkg from 'pg';
const { Pool } = pkg;
import { readFileSync } from 'fs';
import { logger } from './src/utils/logger.js';

const dbConfig = {
  host: process.env.DB_HOST || 'localhost',
  port: parseInt(process.env.DB_PORT) || 5432,
  database: 'postgres', // Connect to default postgres database first
  user: process.env.DB_USER || 'postgres',
  password: process.env.DB_PASSWORD || 'test_password',
};

async function setupDatabase() {
  const pool = new Pool(dbConfig);
  
  try {
    logger.info('🔧 Setting up PostgreSQL database...');
    
    // Test connection
    const client = await pool.connect();
    logger.info('✅ Connected to PostgreSQL');
    
    // Create database if it doesn't exist
    await client.query('CREATE DATABASE trading_bot');
    logger.info('✅ Database "trading_bot" created');
    
    client.release();
    await pool.end();
    
    // Now connect to the new database
    const tradingPool = new Pool({
      ...dbConfig,
      database: 'trading_bot'
    });
    
    const tradingClient = await tradingPool.connect();
    logger.info('✅ Connected to trading_bot database');
    
    // Read and execute schema
    const schema = readFileSync('./src/database/schema.sql', 'utf8');
    await tradingClient.query(schema);
    logger.info('✅ Database schema created');
    
    tradingClient.release();
    await tradingPool.end();
    
    logger.info('🎉 Database setup complete!');
    logger.info('You can now run: npm run trade');
    
  } catch (error) {
    if (error.code === '42P04') {
      logger.info('✅ Database "trading_bot" already exists');
    } else {
      logger.error('❌ Database setup failed:', error.message);
      logger.error('Please ensure PostgreSQL is installed and running');
      logger.error('Make sure your .env file has the correct database credentials');
      process.exit(1);
    }
  }
}

setupDatabase();








