/**
 * DeepSeek AI Client using OpenAI-compatible interface
 * Handles tool calling and prose parsing for trading decisions
 */

import OpenAI from 'openai';
import { logger } from '../utils/logger.js';

export class DeepSeekClient {
  constructor(config) {
    this.apiKey = config.DEEPSEEK_API_KEY;
    this.baseURL = config.DEEPSEEK_BASE_URL || 'https://api.deepseek.com';
    this.model = config.DEEPSEEK_MODEL || 'deepseek-reasoner';
    this.temperature = config.DEEPSEEK_TEMPERATURE || 0.2;
    this.maxTokens = config.DEEPSEEK_MAX_TOKENS || 6000;
    
    // Initialize OpenAI client with DeepSeek configuration
    this.client = new OpenAI({
      apiKey: this.apiKey,
      baseURL: this.baseURL,
      timeout: 30000, // 30 second timeout
      maxRetries: 3
    });
    
    logger.info(`DeepSeek client initialized: ${this.baseURL}, model: ${this.model}`);
  }

  /**
   * Process trading decision with state payload
   * @param {string} systemPrompt - System prompt for the AI
   * @param {string} statePayload - Current market and account state
   * @param {Array} tools - Available tools for function calling
   * @returns {Promise<Object>} Decision result with tool calls or prose
   */
  async processTradingDecision(systemPrompt, statePayload, tools) {
    try {
      logger.info('Processing trading decision with DeepSeek AI');
      
      const messages = [
        {
          role: 'system',
          content: systemPrompt
        },
        {
          role: 'user',
          content: statePayload
        }
      ];

      const requestOptions = {
        model: this.model,
        messages: messages,
        temperature: this.temperature,
        max_tokens: this.maxTokens
      };

      logger.debug('Sending request to DeepSeek AI', {
        model: this.model,
        messageCount: messages.length,
        temperature: this.temperature
      });

      // Add timeout to prevent long waits
      const timeoutPromise = new Promise((_, reject) => {
        setTimeout(() => reject(new Error('DeepSeek API request timeout after 120 seconds')), 120000);
      });
      
      const response = await Promise.race([
        this.client.chat.completions.create(requestOptions),
        timeoutPromise
      ]);
      
      // Save response to file for debugging
      await this.saveResponseToFile(response);
      
      const message = response.choices[0].message;
      
      // Return the raw content for parsing
      // Check both content and reasoning_content (DeepSeek reasoner model uses reasoning_content)
      let responseContent = message.content || message.reasoning_content || '';
      
      if (responseContent) {
        logger.info('Received response from DeepSeek AI');
        
        // Check if response was cut off due to length
        if (message.finish_reason === 'length') {
          logger.warn('Response was truncated due to token limit');
        }
        
        // Check if response used too many tokens
        if (response.usage && response.usage.completion_tokens >= this.maxTokens) {
          logger.warn(`Response may be truncated - used ${response.usage.completion_tokens} tokens (limit: ${this.maxTokens})`);
        }
        
        return {
          type: 'response',
          content: responseContent.trim(),
          usage: response.usage
        };
      }
      
      logger.warn('No content returned from DeepSeek AI');
      return {
        type: 'empty',
        content: null,
        usage: response.usage
      };

    } catch (error) {
      logger.error('Error processing trading decision:', error);
      
      // Save error to file for debugging
      await this.saveErrorToFile(error);
      
      throw error;
    }
  }

  /**
   * Test connection to DeepSeek AI
   * @returns {Promise<boolean>} True if connection successful
   */
  async testConnection() {
    try {
      logger.info('Testing DeepSeek AI connection');
      
      const response = await this.client.chat.completions.create({
        model: this.model,
        messages: [
          {
            role: 'user',
            content: 'Hello, this is a connection test. Please respond with "Connection successful".'
          }
        ],
        max_tokens: 50,
        temperature: 0.1
      });
      
      const content = response.choices[0].message.content;
      logger.info('DeepSeek AI connection test successful:', content);
      return true;
      
    } catch (error) {
      logger.error('DeepSeek AI connection test failed:', error);
      return false;
    }
  }

  /**
   * Save response to file for debugging
   * @param {Object} response - API response
   */
  async saveResponseToFile(response) {
    try {
      const fs = await import('fs');
      const responseData = {
        timestamp: new Date().toISOString(),
        model: this.model,
        response: response,
        usage: response.usage
      };
      
      const responseText = JSON.stringify(responseData, null, 2);
      fs.writeFileSync('deepseek_response.json', responseText);
      logger.debug('DeepSeek response saved to deepseek_response.json');
      
    } catch (error) {
      logger.warn('Failed to save response to file:', error);
    }
  }

  /**
   * Save error to file for debugging
   * @param {Error} error - Error object
   */
  async saveErrorToFile(error) {
    try {
      const fs = await import('fs');
      const errorData = {
        timestamp: new Date().toISOString(),
        model: this.model,
        error: {
          message: error.message,
          stack: error.stack,
          response: error.response?.data || null,
          status: error.response?.status || null
        }
      };
      
      const errorText = JSON.stringify(errorData, null, 2);
      fs.writeFileSync('deepseek_error.json', errorText);
      logger.debug('DeepSeek error saved to deepseek_error.json');
      
    } catch (saveError) {
      logger.warn('Failed to save error to file:', saveError);
    }
  }

  /**
   * Get client configuration
   * @returns {Object} Client configuration
   */
  getConfig() {
    return {
      baseURL: this.baseURL,
      model: this.model,
      temperature: this.temperature,
      maxTokens: this.maxTokens
    };
  }

  /**
   * Update client configuration
   * @param {Object} newConfig - New configuration
   */
  updateConfig(newConfig) {
    if (newConfig.temperature !== undefined) {
      this.temperature = newConfig.temperature;
    }
    if (newConfig.maxTokens !== undefined) {
      this.maxTokens = newConfig.maxTokens;
    }
    if (newConfig.model !== undefined) {
      this.model = newConfig.model;
    }
    
    logger.info('DeepSeek client configuration updated', newConfig);
  }
}
