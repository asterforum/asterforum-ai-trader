/**
 * DeepSeek AI integration with tool calling
 */

import axios from 'axios';
import { SYSTEM_PROMPT, TOOLS } from '../config/prompts.js';
import { logger } from '../utils/logger.js';

export class DeepSeekAI {
  constructor(config, databaseClient = null) {
    this.apiKey = config.DEEPSEEK_API_KEY;
    this.baseURL = config.DEEPSEEK_BASE_URL || 'https://api.deepseek.com';
    this.model = config.DEEPSEEK_MODEL || 'deepseek-reasoner';
    this.temperature = config.DEEPSEEK_TEMPERATURE || 0.2;
    this.maxTokens = config.DEEPSEEK_MAX_TOKENS || 1000;
    this.databaseClient = databaseClient;
    
    // Create axios instance
    this.client = axios.create({
      baseURL: this.baseURL,
      headers: {
        'Authorization': `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json'
      }
    });
  }

  /**
   * Process trading decision with state payload
   */
  async processTradingDecision(statePayload) {
    try {
      logger.info('Processing trading decision with DeepSeek AI');
      
      const requestData = {
        model: this.model,
        messages: [
          {
            role: 'system',
            content: SYSTEM_PROMPT
          },
          {
            role: 'user',
            content: statePayload
          }
        ],
        temperature: this.temperature,
        max_tokens: this.maxTokens
      };

      const response = await this.client.post('/v1/chat/completions', requestData);
      
      // Save the full response to answer.txt
      const fs = await import('fs');
      const responseText = JSON.stringify(response.data, null, 2);
      fs.writeFileSync('answer.txt', responseText);
      logger.info('DeepSeek AI response saved to answer.txt');
      
      const message = response.data.choices[0].message;
      const content = message.content;
      
      if (!content) {
        logger.warn('No content returned from DeepSeek AI');
        return [];
      }

      logger.info('Received text response from DeepSeek AI');
      
      // Save to database if database client is available
      if (this.databaseClient) {
        try {
          await this.databaseClient.logPrompt({
            model: this.model,
            promptText: typeof statePayload === 'string' ? statePayload : JSON.stringify(statePayload),
            responseText: content,
            meta: {
              timestamp: new Date().toISOString(),
              model: this.model,
              temperature: this.temperature,
              maxTokens: this.maxTokens,
              usage: response.data.usage,
              responseType: 'reasoning_and_json'
            }
          });
          logger.info('✅ AI response saved to database');
        } catch (dbError) {
          logger.error('Failed to save AI response to database:', dbError);
        }
      }
      
      // Extract JSON from the response
      try {
        // Look for JSON object in the response
        const jsonMatch = content.match(/\{[\s\S]*\}/);
        if (jsonMatch) {
          const jsonData = JSON.parse(jsonMatch[0]);
          logger.info('Successfully extracted JSON from response');
          return jsonData;
        } else {
          logger.warn('No JSON found in response, returning empty object');
          return {};
        }
      } catch (parseError) {
        logger.error('Failed to parse JSON from response:', parseError);
        logger.info('Raw response content:', content);
        return {};
      }

    } catch (error) {
      logger.error('Error processing trading decision:', error);
      if (error.response) {
        logger.error('API Error Response:', error.response.data);
        
        // Save error response to answer.txt as well
        const fs = await import('fs');
        const errorText = `ERROR RESPONSE:\n${JSON.stringify(error.response.data, null, 2)}\n\nFULL ERROR:\n${JSON.stringify(error, null, 2)}`;
        fs.writeFileSync('answer.txt', errorText);
        logger.info('Error response saved to answer.txt');
      }
      throw error;
    }
  }

  /**
   * Test connection to DeepSeek AI
   */
  async testConnection() {
    try {
      logger.info('Testing DeepSeek AI connection');
      
      const requestData = {
        model: this.model,
        messages: [
          {
            role: 'user',
            content: 'Hello, this is a connection test.'
          }
        ],
        max_tokens: 10
      };

      const response = await this.client.post('/v1/chat/completions', requestData);
      
      logger.info('DeepSeek AI connection successful');
      return true;
    } catch (error) {
      logger.error('DeepSeek AI connection failed:', error);
      if (error.response) {
        logger.error('API Error Response:', error.response.data);
      }
      return false;
    }
  }
}
