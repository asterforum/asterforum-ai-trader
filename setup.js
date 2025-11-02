/**
 * Setup script for DeepSeek AI Trading Bot
 */

import fs from 'fs';
import path from 'path';
import { logger } from './src/utils/logger.js';

async function setup() {
  logger.info('Setting up DeepSeek AI Trading Bot...');
  
  // Check if .env exists
  const envPath = '.env';
  const envExamplePath = 'env.example';
  
  if (!fs.existsSync(envPath)) {
    if (fs.existsSync(envExamplePath)) {
      logger.info('Creating .env file from template...');
      fs.copyFileSync(envExamplePath, envPath);
      logger.info('✓ .env file created from template');
    } else {
      logger.error('✗ env.example file not found');
      return false;
    }
  } else {
    logger.info('✓ .env file already exists');
  }
  
  // Check for required environment variables
  const envContent = fs.readFileSync(envPath, 'utf8');
  const requiredVars = ['DEEPSEEK_API_KEY'];
  
  const missingVars = requiredVars.filter(varName => {
    const regex = new RegExp(`^${varName}=`, 'm');
    return !regex.test(envContent);
  });
  
  if (missingVars.length > 0) {
    logger.warn(`⚠️  Missing required environment variables: ${missingVars.join(', ')}`);
    logger.info('Please edit .env file and add your DeepSeek API key');
    logger.info('Get your API key from: https://platform.deepseek.com/');
  } else {
    logger.info('✓ All required environment variables are set');
  }
  
  logger.info('\n=== Setup Complete ===');
  logger.info('Next steps:');
  logger.info('1. Edit .env file with your DeepSeek API key');
  logger.info('2. Run: npm install');
  logger.info('3. Run: npm test (to test the setup)');
  logger.info('4. Run: npm start (to start the bot)');
  
  return true;
}

setup().catch(error => {
  logger.error('Setup failed:', error);
  process.exit(1);
});

