/**
 * Decision Engine
 * Handles AI decision making with tool-call and prose parsing support
 */

import { DeepSeekAI } from '../ai/deepseek.js';
import { getSystemPrompt, getTools, validateToolCall } from './systemPrompt.js';
import { logger } from '../utils/logger.js';
import { getRiskBasedAllocation } from '../config/riskTiers.js';

export class DecisionEngine {
  constructor(config, databaseClient = null) {
    this.config = config;
    this.databaseClient = databaseClient;
    this.deepseekClient = new DeepSeekAI(config, databaseClient);
    this.systemPrompt = getSystemPrompt();
    this.tools = getTools();
  }

  /**
   * Process trading decision
   * @param {string} statePayload - Current market and account state
   * @returns {Promise<Object>} Decision result with actions
   */
  async processDecision(statePayload) {
    try {
      logger.info('Processing trading decision with DeepSeek AI');
      
      const response = await this.deepseekClient.processTradingDecision(statePayload);
      
      // Check if response exists
      if (!response) {
        logger.warn('No response from AI');
        return {
          type: 'error',
          actions: [],
          reason: 'No response from AI'
        };
      }
      
      // Check if response is empty
      if (Object.keys(response).length === 0) {
        logger.warn('Empty response from AI');
        return {
          type: 'error',
          actions: [],
          reason: 'Empty response from AI'
        };
      }
      
      // The new AI returns JSON directly, so process it
      try {
        logger.info('Processing AI response as JSON');
        
        // Process the trading decisions JSON format
        return await this.processTradingDecisions(response);
      } catch (parseError) {
        logger.error('Failed to process AI response:', parseError);
        return {
          type: 'error',
          actions: [],
          reason: 'Failed to process AI response'
        };
      }
    } catch (error) {
      logger.error('Error processing trading decision:', error);
      return {
        type: 'error',
        actions: [],
        reason: `Error processing decision: ${error.message}`
      };
    }
  }

  /**
   * Process tool calls from AI
   * @param {Array} toolCalls - Array of tool calls
   * @returns {Promise<Object>} Processed actions
   */
  async processToolCalls(toolCalls) {
    try {
      logger.info(`Processing ${toolCalls.length} tool calls`);
      
      const actions = [];
      
      for (const toolCall of toolCalls) {
        const { name, arguments: args } = toolCall.function;
        
        // Validate tool call
        if (!validateToolCall(name, args)) {
          logger.warn(`Invalid tool call: ${name}`, args);
          continue;
        }
        
        const action = {
          type: 'tool_call',
          tool: name,
          arguments: args,
          id: toolCall.id
        };
        
        actions.push(action);
        logger.info(`Added action: ${name}`, args);
      }
      
      return {
        type: 'tool_calls',
        actions: actions,
        count: actions.length
      };
    } catch (error) {
      logger.error('Error processing tool calls:', error);
      return {
        type: 'error',
        actions: [],
        reason: `Error processing tool calls: ${error.message}`
      };
    }
  }

  /**
   * Process trading decisions JSON format
   * @param {Object} tradingDecisions - Trading decisions JSON
   * @returns {Promise<Object>} Parsed actions
   */
  async processTradingDecisions(tradingDecisions) {
    try {
      logger.info('Processing trading decisions JSON format');
      
      const actions = [];
      
      for (const [symbol, decision] of Object.entries(tradingDecisions)) {
        const args = decision.trade_signal_args;
        
        if (args.signal === 'hold') {
          // Hold position - check if TP/SL targets are provided
          logger.info(`Holding position in ${symbol}`);
          
          // Check if TP/SL targets are provided in hold signal
          if (args.profit_target || args.take_profit || args.stop_loss) {
            const takeProfit = args.profit_target || args.take_profit;
            const stopLoss = args.stop_loss;
            
            if (takeProfit || stopLoss) {
              logger.info(`Setting TP/SL targets for ${symbol}: TP=${takeProfit}, SL=${stopLoss}`);
              actions.push({
                type: 'tool_call',
                tool: 'update_tpsl',
                arguments: {
                  symbol: args.symbol || symbol,
                  take_profit: takeProfit,
                  stop_loss: stopLoss,
                  trailing_stop: args.trailing_stop || null,
                  notes: args.justification || args.notes || 'AI decision to set TP/SL targets'
                }
              });
            }
          }
          continue;
        } else if (args.signal === 'close_position') {
          // Check if this is actually a TP/SL update disguised as close_position
          const reason = args.justification || 'AI decision to close position';
          const reasonLower = reason.toLowerCase();
          
          // Keywords that indicate TP/SL setting rather than closing
          const tpslKeywords = ['setting tp', 'setting sl', 'take profit', 'stop loss', 
                                'tp at', 'sl at', 'update tp', 'update sl',
                                'set tp', 'set sl', 'oco', 'lock profits', 'protect with stop'];
          
          const isTpslUpdate = tpslKeywords.some(keyword => reasonLower.includes(keyword));
          
          // Extract TP/SL values from reason if present
          const tpMatch = reason.match(/tp\s*(?:at|:)?\s*(\d+)/i);
          const slMatch = reason.match(/sl\s*(?:at|:)?\s*(\d+)/i);
          const takeProfitValue = tpMatch ? parseFloat(tpMatch[1]) : null;
          const stopLossValue = slMatch ? parseFloat(slMatch[1]) : null;
          
          if (isTpslUpdate || takeProfitValue || stopLossValue) {
            // This is actually a TP/SL update, convert it
            logger.warn(`Converting close_position to update_tpsl for ${symbol} - reason suggests TP/SL update`);
            actions.push({
              type: 'tool_call',
              tool: 'update_tpsl',
              arguments: {
                symbol: symbol,
                take_profit: args.take_profit || args.profit_target || takeProfitValue || null,
                stop_loss: args.stop_loss || stopLossValue || null,
                trailing_stop: args.trailing_stop || null,
                notes: reason
              }
            });
          } else {
            // Genuine close position
            actions.push({
              type: 'tool_call',
              tool: 'close_position',
              arguments: {
                symbol: symbol,
                reason: reason
              }
            });
          }
        } else if (args.signal === 'update_tpsl') {
          actions.push({
            type: 'tool_call',
            tool: 'update_tpsl',
            arguments: {
              symbol: args.symbol || symbol,
              take_profit: args.take_profit,
              stop_loss: args.stop_loss,
              trailing_stop: args.trailing_stop || null,
              notes: args.notes || 'AI decision to set TP/SL targets'
            }
          });
        } else if (args.signal === 'long' || args.signal === 'short' || args.signal === 'open_long' || args.signal === 'open_short') {
          // Create simple actions like the examples - NO COMPLEX VALIDATION
          actions.push({
            type: 'tool_call',
            tool: 'place_order',
            arguments: {
              symbol: symbol,
              side: args.signal === 'open_long' ? 'long' : args.signal === 'open_short' ? 'short' : args.signal,
              qty: args.quantity,
              leverage: args.leverage,
              entry: args.signal === 'open_long' || args.signal === 'long' ? 'BUY' : 'SELL'
              // NO stop_loss, take_profit, confidence, allocation_percentage - keep it simple like examples
            }
          });
        }
      }
      
      return {
        type: 'trading_decisions',
        actions: actions,
        reason: 'Processed trading decisions JSON format'
      };
    } catch (error) {
      logger.error('Error processing trading decisions:', error);
      return {
        type: 'error',
        actions: [],
        reason: `Error processing trading decisions: ${error.message}`
      };
    }
  }

  /**
   * Parse prose decision from AI
   * @param {string} content - Prose content from AI
   * @returns {Promise<Object>} Parsed actions
   */
  async parseProseDecision(content) {
    try {
      logger.info('Parsing prose decision from AI');
      logger.debug('AI prose content:', content);
      
      const actions = [];
      const lowerContent = content.toLowerCase();
      
      // Check for hold/no action
      if (this.isHoldDecision(lowerContent)) {
        actions.push({
          type: 'log_note',
          reason: 'Hold current positions',
          details: content
        });
        return {
          type: 'prose_parsed',
          actions: actions,
          count: actions.length
        };
      }
      
      // Check for close position
      const closeMatch = this.parseClosePosition(lowerContent);
      if (closeMatch) {
        actions.push({
          type: 'close_position',
          symbol: closeMatch.symbol,
          reason: closeMatch.reason
        });
      }
      
      // Check for place order
      const orderMatch = this.parsePlaceOrder(lowerContent);
      if (orderMatch) {
        actions.push({
          type: 'place_order',
          ...orderMatch
        });
      }
      
      // Check for modify orders
      const modifyMatch = this.parseModifyOrders(lowerContent);
      if (modifyMatch) {
        actions.push({
          type: 'modify_orders',
          ...modifyMatch
        });
      }
      
      // If no specific actions found, log the decision
      if (actions.length === 0) {
        actions.push({
          type: 'log_note',
          reason: 'No specific action identified',
          details: content
        });
      }
      
      return {
        type: 'prose_parsed',
        actions: actions,
        count: actions.length
      };
    } catch (error) {
      logger.error('Error parsing prose decision:', error);
      return {
        type: 'error',
        actions: [{
          type: 'log_note',
          reason: 'Error parsing prose decision',
          details: content
        }],
        count: 1
      };
    }
  }

  /**
   * Check if decision is to hold/no action
   * @param {string} content - Lowercase content
   * @returns {boolean} True if hold decision
   */
  isHoldDecision(content) {
    const holdKeywords = [
      'hold',
      'no action',
      'maintain',
      'wait',
      'no entries',
      'no new entries',
      'no trades',
      'stay',
      'keep'
    ];
    
    return holdKeywords.some(keyword => content.includes(keyword));
  }

  /**
   * Parse close position from prose
   * @param {string} content - Lowercase content
   * @returns {Object|null} Close position data or null
   */
  parseClosePosition(content) {
    const closeKeywords = ['close', 'exit', 'sell', 'buy'];
    const symbols = ['btc', 'eth', 'sol', 'bnb', 'xrp', 'doge'];
    
    for (const keyword of closeKeywords) {
      if (content.includes(keyword)) {
        for (const symbol of symbols) {
          if (content.includes(symbol)) {
            return {
              symbol: symbol.toUpperCase() + 'USDT',
              reason: `Close ${symbol} position`
            };
          }
        }
      }
    }
    
    return null;
  }

  /**
   * Parse place order from prose
   * @param {string} content - Lowercase content
   * @returns {Object|null} Place order data or null
   */
  parsePlaceOrder(content) {
    const longKeywords = ['long', 'buy', 'bullish'];
    const shortKeywords = ['short', 'sell', 'bearish'];
    const symbols = ['btc', 'eth', 'sol', 'bnb', 'xrp', 'doge'];
    
    let side = null;
    if (longKeywords.some(keyword => content.includes(keyword))) {
      side = 'long';
    } else if (shortKeywords.some(keyword => content.includes(keyword))) {
      side = 'short';
    }
    
    if (!side) return null;
    
    for (const symbol of symbols) {
      if (content.includes(symbol)) {
        // Extract basic order parameters (simplified parsing)
        const qty = this.extractNumber(content, 'qty', 'quantity', 'size') || 0.001;
        const leverage = this.extractNumber(content, 'leverage', 'lev') || 10;
        const entry = content.includes('market') ? 'market' : 'limit';
        const limitPrice = this.extractNumber(content, 'price', 'limit') || null;
        const stopLoss = this.extractNumber(content, 'sl', 'stop', 'stop loss') || null;
        const takeProfit = this.extractNumber(content, 'tp', 'target', 'take profit') || null;
        
        return {
          symbol: symbol.toUpperCase() + 'USDT',
          side: side,
          qty: qty,
          leverage: leverage,
          entry: entry,
          limit_price: limitPrice,
          stop_loss: stopLoss,
          take_profit: takeProfit,
          invalidation: 'Price breaks key support/resistance',
          rationale: `AI decision: ${content.substring(0, 100)}...`,
          confidence: 0.7 // Default confidence for prose decisions
        };
      }
    }
    
    return null;
  }

  /**
   * Parse modify orders from prose
   * @param {string} content - Lowercase content
   * @returns {Object|null} Modify orders data or null
   */
  parseModifyOrders(content) {
    const modifyKeywords = ['modify', 'adjust', 'update', 'change'];
    const symbols = ['btc', 'eth', 'sol', 'bnb', 'xrp', 'doge'];
    
    if (!modifyKeywords.some(keyword => content.includes(keyword))) {
      return null;
    }
    
    for (const symbol of symbols) {
      if (content.includes(symbol)) {
        const stopLoss = this.extractNumber(content, 'sl', 'stop', 'stop loss');
        const takeProfit = this.extractNumber(content, 'tp', 'target', 'take profit');
        
        if (stopLoss || takeProfit) {
          return {
            symbol: symbol.toUpperCase() + 'USDT',
            stop_loss: stopLoss,
            take_profit: takeProfit,
            reason: `Modify orders: ${content.substring(0, 50)}...`
          };
        }
      }
    }
    
    return null;
  }

  /**
   * Extract number from text
   * @param {string} text - Text to search
   * @param {...string} keywords - Keywords to search for
   * @returns {number|null} Extracted number or null
   */
  extractNumber(text, ...keywords) {
    for (const keyword of keywords) {
      const regex = new RegExp(`${keyword}[\\s:=]+([0-9.]+)`, 'i');
      const match = text.match(regex);
      if (match) {
        return parseFloat(match[1]);
      }
    }
    return null;
  }

  /**
   * Test the decision engine
   * @returns {Promise<boolean>} True if test successful
   */
  async test() {
    try {
      logger.info('Testing decision engine');
      
      const testPayload = 'Test state payload for decision engine testing';
      const result = await this.processDecision(testPayload);
      
      logger.info('Decision engine test result:', result);
      return true;
    } catch (error) {
      logger.error('Decision engine test failed:', error);
      return false;
    }
  }

  /**
   * Get decision engine status
   * @returns {Object} Status information
   */
  getStatus() {
    return {
      deepseekClient: this.deepseekClient.getConfig(),
      toolsCount: this.tools.length,
      systemPromptLength: this.systemPrompt.length
    };
  }
}
