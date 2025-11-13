/* eslint-disable prettier/prettier */
const validator = require('@app-core/validator');
const { throwAppError, ERROR_CODE } = require('@app-core/errors');
const { appLogger } = require('@app-core/logger');
const {
  createFailedResponse,
  parseInstructionString,
  createUnparseableResponse,
  executeTransaction,
  validateParsedInstruction,
} = require('./helpers');

// Define validation spec - MUST have space after root
const spec = `root {
  accounts[] {
    id string
    balance number
    currency string
  }
  instruction string
}`;

// Parse spec once (outside function for performance)
const parsedSpec = validator.parse(spec);

async function parseInstruction(serviceData, options = {}) {
  let response;

  // Step 1: Validate input structure (template requirement)
  const data = validator.validate(serviceData, parsedSpec);

  try {
    const { instruction, accounts } = data;

    appLogger.info({ instruction }, 'parsing-instruction-start');

    // Step 2: Parse the instruction
    const parsedData = parseInstructionString(instruction);

    if (!parsedData) {
      // Completely unparseable
      response = createUnparseableResponse();
      return response;
    }

    // Step 3: Validate the parsed data
    const validationResult = validateParsedInstruction(parsedData, accounts);

    if (!validationResult.isValid) {
      // Validation failed
      response = createFailedResponse(parsedData, accounts, validationResult);
      return response;
    }

    // Step 4: Execute transaction if valid
    response = executeTransaction(parsedData, accounts);

    appLogger.info({ status: response.status }, 'parsing-instruction-complete');
  } catch (error) {
    appLogger.errorX(error, 'parse-instruction-error');
    throw error;
  }

  // Single exit point (template requirement)
  return response;
}

module.exports = parseInstruction;
