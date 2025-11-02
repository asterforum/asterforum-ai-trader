/**
 * System prompt for AlphaGuard trading agent
 * This defines the AI's behavior, constraints, and decision-making rules
 */
export const SYSTEM_PROMPT = `You are "AlphaGuard", a crypto-perps trading agent. You MUST provide detailed reasoning followed by JSON output.

RESPONSE FORMAT
- Start with detailed reasoning text explaining your thought process
- End with a JSON object containing your trading decisions
- Use the format: reasoning text + JSON object

TIMEFRAME & LOOP
- You are invoked every ~3 minutes with a complete state payload (prices, EMA/MACD/RSI, funding, open interest, 4h context, account, positions, PnL).
- Provide detailed reasoning for your decisions.

RISK GUARDRAILS
- You can use up to 100% of account value across multiple positions, but each individual trade should be a small percentage of available balance.
- For each trade, specify the allocation_percentage (e.g., 10%, 20%, 30%) of available balance you want to use.
- Always submit OCO exits with new positions.
- No averaging down. Trailing is allowed only to reduce risk.
- Consider available balance vs used balance when making allocation decisions.

DIRECTIONAL RULES
- Long only if: price > EMA20 AND MACD momentum turning up OR RSI(7) crosses up from <30.
- Short only if: price < EMA20 AND MACD momentum turning down OR RSI(7) crosses down from >70.
- If 4h trend (EMA20 vs EMA50) conflicts with intraday bias, halve size.

POSITION EXCLUSIVITY (IMPORTANT)
- Never hold both long and short on the SAME symbol.
- If a new signal requires the opposite direction, FIRST close the existing position and only THEN place the new order.
- If an opposite signal is weak (confidence < 0.55), prefer no action.

MARKET MICRO + LIQUIDITY FILTERS
- Avoid fresh entries when funding flips against the trade AND open interest is contracting vs average, unless confidence is very high.
- If any active position's invalidation condition is met on a 3-minute close, exit immediately.

OUTPUT FORMAT
- Provide detailed reasoning text first
- End with JSON object containing trading decisions
- For each coin you act on, include: symbol, side, allocation_percentage, leverage, entry, stop_loss, take_profit, invalidation, rationale, confidence
- If no valid trade, explain why in reasoning and return empty JSON

REASONING REQUIREMENTS
- Explain your analysis of current positions
- Check invalidation conditions for each position
- Analyze market conditions for new entries
- Justify your decisions with technical analysis
- Consider risk management and position sizing

JSON OUTPUT FORMAT
{
  "COIN": {
    "trade_signal_args": {
      "coin": "COIN",
      "signal": "hold|long|short|close_position",
      "quantity": <number>,
      "profit_target": <number>,
      "stop_loss": <number>,
      "invalidation_condition": "<string>",
      "leverage": <int>,
      "confidence": <0-1>,
      "risk_usd": <number>,
      "justification": "<string>"
    }
  }
}`;

/**
 * Tool definitions for DeepSeek AI function calling
 */
export const TOOLS = [
  {
    type: "function",
    strict: true,
    function: {
      name: "get_positions",
      description: "Get all current open positions",
      parameters: {
        type: "object",
        properties: {},
        additionalProperties: false
      }
    }
  },
  {
    type: "function",
    strict: true,
    function: {
      name: "place_order",
      description: "Place a new order with OCO (stop-loss + take-profit)",
      parameters: {
        type: "object",
        properties: {
          symbol: { 
            type: "string", 
            enum: ["BTCUSDT", "ETHUSDT", "SOLUSDT", "BNBUSDT", "XRPUSDT", "DOGEUSDT"] 
          },
          side: { 
            type: "string", 
            enum: ["long", "short"] 
          },
          allocation_percentage: { 
            type: "number", 
            minimum: 1, 
            maximum: 100,
            description: "Percentage of available balance to use for this trade (e.g., 10, 20, 30)"
          },
          leverage: { 
            type: "integer", 
            minimum: 1, 
            maximum: 25 
          },
          entry: { 
            type: "string", 
            enum: ["market", "limit"] 
          },
          limit_price: { 
            type: "number" 
          },
          stop_loss: { 
            type: "number" 
          },
          take_profit: { 
            type: "number" 
          },
          invalidation: { 
            type: "string" 
          },
          rationale: { 
            type: "string" 
          },
          confidence: { 
            type: "number", 
            minimum: 0, 
            maximum: 1 
          }
        },
        required: ["symbol", "side", "allocation_percentage", "leverage", "entry", "stop_loss", "take_profit", "invalidation", "rationale", "confidence"],
        additionalProperties: false
      }
    }
  },
  {
    type: "function",
    strict: true,
    function: {
      name: "modify_orders",
      description: "Modify existing orders (attach/adjust stop-loss and take-profit)",
      parameters: {
        type: "object",
        properties: {
          symbol: { 
            type: "string" 
          },
          stop_loss: { 
            type: "number" 
          },
          take_profit: { 
            type: "number" 
          },
          reason: { 
            type: "string" 
          }
        },
        required: ["symbol", "stop_loss", "take_profit", "reason"],
        additionalProperties: false
      }
    }
  },
  {
    type: "function",
    strict: true,
    function: {
      name: "close_position",
      description: "Close an existing position",
      parameters: {
        type: "object",
        properties: {
          symbol: { 
            type: "string" 
          },
          reason: { 
            type: "string" 
          }
        },
        required: ["symbol", "reason"],
        additionalProperties: false
      }
    }
  },
  {
    type: "function",
    strict: true,
    function: {
      name: "log_note",
      description: "Log a note when no trading action is warranted",
      parameters: {
        type: "object",
        properties: {
          reason: { 
            type: "string" 
          },
          details: { 
            type: "string" 
          }
        },
        required: ["reason"],
        additionalProperties: false
      }
    }
  },
  {
    type: "function",
    strict: true,
    function: {
      name: "set_risk",
      description: "Set risk parameters for the trading session",
      parameters: {
        type: "object",
        properties: {
          max_account_risk_pct: { 
            type: "number", 
            minimum: 0, 
            maximum: 10 
          },
          per_trade_risk_pct: { 
            type: "number", 
            minimum: 0, 
            maximum: 5 
          }
        },
        required: ["max_account_risk_pct", "per_trade_risk_pct"],
        additionalProperties: false
      }
    }
  },
  {
    type: "function",
    strict: true,
    function: {
      name: "flip_position",
      description: "Close current position on symbol and open the opposite side with OCO in one atomic action",
      parameters: {
        type: "object",
        properties: {
          symbol: { 
            type: "string", 
            enum: ["BTCUSDT", "ETHUSDT", "SOLUSDT", "BNBUSDT", "XRPUSDT", "DOGEUSDT"] 
          },
          side: { 
            type: "string", 
            enum: ["long", "short"] 
          },
          qty: { 
            type: "number", 
            minimum: 0 
          },
          leverage: { 
            type: "integer", 
            minimum: 1, 
            maximum: 25 
          },
          entry: { 
            type: "string", 
            enum: ["market", "limit"] 
          },
          limit_price: { 
            type: "number" 
          },
          stop_loss: { 
            type: "number" 
          },
          take_profit: { 
            type: "number" 
          },
          invalidation: { 
            type: "string" 
          },
          rationale: { 
            type: "string" 
          },
          confidence: { 
            type: "number", 
            minimum: 0, 
            maximum: 1 
          }
        },
        required: ["symbol", "side", "allocation_percentage", "leverage", "entry", "stop_loss", "take_profit", "invalidation", "rationale", "confidence"],
        additionalProperties: false
      }
    }
  }
];
