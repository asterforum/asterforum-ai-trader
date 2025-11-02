/**
 * PostgreSQL Setup Script
 * Helps set up the database for the trading bot
 */

import dotenv from 'dotenv';
import { exec } from 'child_process';
import { promisify } from 'util';

// Load environment variables
dotenv.config();

const execAsync = promisify(exec);

async function setupPostgreSQL() {
  console.log('🐘 PostgreSQL Setup for Trading Bot');
  console.log('================================');
  
  try {
    // Test if psql is available
    console.log('1. Testing PostgreSQL connection...');
    const psqlPath = 'C:\\Program Files\\PostgreSQL\\18\\bin\\psql.exe';
    const { stdout } = await execAsync(`"${psqlPath}" --version`);
    console.log('✅ PostgreSQL found:', stdout.trim());
    
    // Get database configuration from environment
    const dbConfig = {
      host: process.env.DB_HOST || 'localhost',
      port: process.env.DB_PORT || 5432,
      database: process.env.DB_NAME || 'trading_bot',
      user: process.env.DB_USER || 'postgres',
      password: process.env.DB_PASSWORD || ''
    };
    
    console.log('\n2. Database Configuration:');
    console.log(`   Host: ${dbConfig.host}`);
    console.log(`   Port: ${dbConfig.port}`);
    console.log(`   Database: ${dbConfig.database}`);
    console.log(`   User: ${dbConfig.user}`);
    console.log(`   Password: ${dbConfig.password ? '***' + dbConfig.password.slice(-3) : 'Not set'}`);
    
    // Test connection
    console.log('\n3. Testing database connection...');
    const connectionString = `postgresql://${dbConfig.user}:${dbConfig.password}@${dbConfig.host}:${dbConfig.port}/postgres`;
    
    try {
      await execAsync(`"${psqlPath}" "${connectionString}" -c "SELECT 1;"`);
      console.log('✅ Connection to PostgreSQL successful');
      
      // Create database if it doesn't exist
      console.log('\n4. Creating database...');
      try {
        await execAsync(`"${psqlPath}" "${connectionString}" -c "CREATE DATABASE ${dbConfig.database};"`);
        console.log(`✅ Database '${dbConfig.database}' created`);
      } catch (error) {
        if (error.message.includes('already exists')) {
          console.log(`✅ Database '${dbConfig.database}' already exists`);
        } else {
          throw error;
        }
      }
      
      // Test connection to the trading bot database
      console.log('\n5. Testing connection to trading bot database...');
      const tradingDbConnection = `postgresql://${dbConfig.user}:${dbConfig.password}@${dbConfig.host}:${dbConfig.port}/${dbConfig.database}`;
      await execAsync(`"${psqlPath}" "${tradingDbConnection}" -c "SELECT 1;"`);
      console.log('✅ Connection to trading bot database successful');
      
      console.log('\n🎉 PostgreSQL setup complete!');
      console.log('You can now run: npm run trade');
      
    } catch (error) {
      console.log('❌ Database connection failed:', error.message);
      console.log('\n🔧 Troubleshooting:');
      console.log('1. Make sure PostgreSQL is running');
      console.log('2. Check your .env file has correct DB_PASSWORD');
      console.log('3. Verify the user has proper permissions');
      console.log('4. Try connecting manually: psql -U postgres -h localhost');
    }
    
  } catch (error) {
    console.log('❌ PostgreSQL not found or not accessible');
    console.log('\n📥 To install PostgreSQL:');
    console.log('1. Download from: https://www.postgresql.org/download/windows/');
    console.log('2. Install with default settings');
    console.log('3. Set a password for the postgres user');
    console.log('4. Update your .env file with the correct password');
    console.log('5. Run this script again');
  }
}

setupPostgreSQL();
