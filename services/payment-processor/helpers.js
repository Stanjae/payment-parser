/* eslint-disable prettier/prettier */

const { appLogger } = require('@app-core/logger');
const PaymentMessages = require('@app/messages/payment');

const STATUS_CODES = {
  AP00: 'AP00',
  AP02: 'AP02',
  AM01: 'AM01',
  CU01: 'CU01',
  CU02: 'CU02',
  AC01: 'AC01',
  AC02: 'AC02',
  AC03: 'AC03',
  AC04: 'AC04',
  DT01: 'DT01',
  SY01: 'SY01',
  SY02: 'SY02',
  SY03: 'SY03',
};

function createFailedResponse(parsed, accounts, validationResult) {
  // Find accounts if they exist
  const responseAccounts = [];

  if (parsed.debit_account && parsed.credit_account) {
    for (let i = 0; i < accounts.length; i++) {
      const acc = accounts[i];
      if (acc.id === parsed.debit_account || acc.id === parsed.credit_account) {
        responseAccounts.push({
          id: acc.id,
          balance: acc.balance,
          balance_before: acc.balance,
          currency: acc.currency,
        });
      }
    }
  }

  return {
    type: parsed.type,
    amount: parsed.amount ? parseInt(parsed.amount, 10) : null,
    currency: parsed.currency,
    debit_account: parsed.debit_account,
    credit_account: parsed.credit_account,
    execute_by: parsed.execute_by,
    status: 'failed',
    status_reason: validationResult.message,
    status_code: validationResult.code,
    accounts: responseAccounts,
  };
}

function parseCreditFormat(cleaned, upper) {
  // CREDIT [amount] [currency] TO ACCOUNT [account_id] FOR DEBIT FROM ACCOUNT [account_id] [ON [date]]

  // Similar logic but different keyword order
  const toIndex = upper.indexOf(' TO ACCOUNT ');
  const forIndex = upper.indexOf(' FOR ');
  const fromIndex = upper.indexOf(' FROM ACCOUNT ', forIndex);
  const onIndex = upper.indexOf(' ON ');

  if (toIndex === -1 || forIndex === -1 || fromIndex === -1) {
    return null;
  }

  if (!(toIndex < forIndex && forIndex < fromIndex)) {
    return null;
  }

  // Extract amount and currency
  const amountCurrencyPart = cleaned.substring(6, toIndex).trim();
  const amountCurrencyParts = amountCurrencyPart.split(' ');

  if (amountCurrencyParts.length !== 2) {
    return null;
  }

  const amount = amountCurrencyParts[0];
  const currency = amountCurrencyParts[1].toUpperCase();

  // Extract credit account (between TO ACCOUNT and FOR)
  const toAccountStart = toIndex + 12;
  const creditAccount = cleaned.substring(toAccountStart, forIndex).trim();

  // Extract debit account (between FROM ACCOUNT and ON/end)
  const fromAccountStart = fromIndex + 14;
  const debitAccount =
    onIndex !== -1
      ? cleaned.substring(fromAccountStart, onIndex).trim()
      : cleaned.substring(fromAccountStart).trim();

  // Extract date
  let executeBy = null;
  if (onIndex !== -1) {
    executeBy = cleaned.substring(onIndex + 4).trim();
  }

  return {
    type: 'CREDIT',
    amount,
    currency,
    debit_account: debitAccount,
    credit_account: creditAccount,
    execute_by: executeBy,
  };
}

function parseDebitFormat(cleaned, upper) {
  // DEBIT [amount] [currency] FROM ACCOUNT [account_id] FOR CREDIT TO ACCOUNT [account_id] [ON [date]]

  // Find keyword positions
  const fromIndex = upper.indexOf(' FROM ');
  const forIndex = upper.indexOf(' FOR ');
  const toIndex = upper.indexOf(' TO ACCOUNT ', forIndex);
  const onIndex = upper.indexOf(' ON ');

  // Validate keyword presence and order
  if (fromIndex === -1 || forIndex === -1 || toIndex === -1) {
    return null;
  }

  if (!(fromIndex < forIndex && forIndex < toIndex)) {
    return null;
  }

  // Extract amount and currency (between DEBIT and FROM)
  const amountCurrencyPart = cleaned.substring(5, fromIndex).trim();
  const amountCurrencyParts = amountCurrencyPart.split(' ');

  if (amountCurrencyParts.length !== 2) {
    return null;
  }

  const amount = amountCurrencyParts[0];
  const currency = amountCurrencyParts[1].toUpperCase();

  // Extract debit account (between FROM ACCOUNT and FOR)
  const fromAccountStart = fromIndex + 14; // ' FROM ACCOUNT '.length
  const debitAccount = cleaned.substring(fromAccountStart, forIndex).trim();

  // Extract credit account (between TO ACCOUNT and ON/end)
  const toAccountStart = toIndex + 12; // ' TO ACCOUNT '.length
  const creditAccount =
    onIndex !== -1
      ? cleaned.substring(toAccountStart, onIndex).trim()
      : cleaned.substring(toAccountStart).trim();

  // Extract date if present
  let executeBy = null;
  if (onIndex !== -1) {
    executeBy = cleaned.substring(onIndex + 4).trim();
  }

  return {
    type: 'DEBIT',
    amount,
    currency,
    debit_account: debitAccount,
    credit_account: creditAccount,
    execute_by: executeBy,
  };
}

function parseInstructionString(instruction) {
  try {
    // Clean up instruction
    const cleaned = instruction.trim().replace(/\s+/g, ' ');
    const upper = cleaned.toUpperCase();

    // Determine type
    const isDebit = upper.indexOf('DEBIT') === 0;
    const isCredit = upper.indexOf('CREDIT') === 0;

    if (!isDebit && !isCredit) {
      return null;
    }

    const type = isDebit ? 'DEBIT' : 'CREDIT';

    // Extract components based on type
    if (type === 'DEBIT') {
      return parseDebitFormat(cleaned, upper);
    }
    return parseCreditFormat(cleaned, upper);
  } catch (error) {
    appLogger.warn({ error: error.message }, 'parsing-failed');
    return null;
  }
}

function createUnparseableResponse() {
  return {
    type: null,
    amount: null,
    currency: null,
    debit_account: null,
    credit_account: null,
    execute_by: null,
    status: 'failed',
    status_reason: PaymentMessages.MALFORMED_INSTRUCTION,
    status_code: STATUS_CODES.SY03,
    accounts: [],
  };
}

function isValidAmount(amountStr) {
  if (!amountStr) return false;

  // Check if it's a positive integer (no decimals, no negatives)
  const num = parseInt(amountStr, 10);
  return num > 0 && num.toString() === amountStr;
}

function isValidAccountId(accountId) {
  if (!accountId) return false;

  // Can contain: letters, numbers, hyphens, periods, at symbols
  for (let i = 0; i < accountId.length; i++) {
    const char = accountId.charAt(i);
    const isValid =
      (char >= 'a' && char <= 'z') ||
      (char >= 'A' && char <= 'Z') ||
      (char >= '0' && char <= '9') ||
      char === '-' ||
      char === '.' ||
      char === '@';

    if (!isValid) return false;
  }

  return true;
}

// Helper: Validate date format YYYY-MM-DD
function isValidDate(dateStr) {
  if (!dateStr || dateStr.length !== 10) return false;

  const parts = dateStr.split('-');
  if (parts.length !== 3) return false;

  const year = parts[0];
  const month = parts[1];
  const day = parts[2];

  if (year.length !== 4 || month.length !== 2 || day.length !== 2) return false;

  const yearNum = parseInt(year, 10);
  const monthNum = parseInt(month, 10);
  const dayNum = parseInt(day, 10);

  if (Number.isNaN(yearNum) || Number.isNaN(monthNum) || Number.isNaN(dayNum)) return false;
  if (monthNum < 1 || monthNum > 12) return false;
  if (dayNum < 1 || dayNum > 31) return false;

  return true;
}

// Helper: Validate parsed instruction
function validateParsedInstruction(parsed, accounts) {
  // Validate amount
  if (!isValidAmount(parsed.amount)) {
    return { isValid: false, code: STATUS_CODES.AM01, message: PaymentMessages.INVALID_AMOUNT };
  }

  // Validate account ID format
  if (!isValidAccountId(parsed.debit_account) || !isValidAccountId(parsed.credit_account)) {
    return { isValid: false, code: STATUS_CODES.AC04, message: PaymentMessages.INVALID_ACCOUNT_ID };
  }

  // Validate accounts exist
  const debitAcc = accounts.find((a) => a.id === parsed.debit_account);
  const creditAcc = accounts.find((a) => a.id === parsed.credit_account);

  if (!debitAcc || !creditAcc) {
    return { isValid: false, code: STATUS_CODES.AC03, message: PaymentMessages.ACCOUNT_NOT_FOUND };
  }

  // Validate not same account
  if (parsed.debit_account === parsed.credit_account) {
    return { isValid: false, code: STATUS_CODES.AC02, message: PaymentMessages.SAME_ACCOUNT_ERROR };
  }

  // Validate currency
  const supportedCurrencies = ['NGN', 'USD', 'GBP', 'GHS'];
  if (!supportedCurrencies.includes(parsed.currency)) {
    return {
      isValid: false,
      code: STATUS_CODES.CU02,
      message: PaymentMessages.UNSUPPORTED_CURRENCY,
    };
  }

  // Validate currency match
  if (debitAcc.currency !== parsed.currency || creditAcc.currency !== parsed.currency) {
    return { isValid: false, code: STATUS_CODES.CU01, message: PaymentMessages.CURRENCY_MISMATCH };
  }

  // Validate sufficient funds
  const amount = parseInt(parsed.amount, 10);
  if (debitAcc.balance < amount) {
    return { isValid: false, code: STATUS_CODES.AC01, message: PaymentMessages.INSUFFICIENT_FUNDS };
  }

  // Validate date format if present
  if (parsed.execute_by && !isValidDate(parsed.execute_by)) {
    return {
      isValid: false,
      code: STATUS_CODES.DT01,
      message: PaymentMessages.INVALID_DATE_FORMAT,
    };
  }

  return { isValid: true };
}

// Helper: Check if amount is valid positive integer

// Helper: Validate account ID format

// Helper: Build response accounts in correct order
function buildResponseAccounts(accounts, debitId, creditId, debitBefore, creditBefore) {
  const result = [];

  for (let i = 0; i < accounts.length; i++) {
    const acc = accounts[i];
    if (acc.id === debitId) {
      result.push({
        id: acc.id,
        balance: acc.balance,
        balance_before: debitBefore,
        currency: acc.currency,
      });
    } else if (acc.id === creditId) {
      result.push({
        id: acc.id,
        balance: acc.balance,
        balance_before: creditBefore,
        currency: acc.currency,
      });
    }
  }

  return result;
}

// Helper: Execute transaction
function executeTransaction(parsed, accounts) {
  const amount = parseInt(parsed.amount, 10);

  const debitAcc = accounts.find((a) => a.id === parsed.debit_account);
  const creditAcc = accounts.find((a) => a.id === parsed.credit_account);

  // Save original balances
  const debitBalanceBefore = debitAcc.balance;
  const creditBalanceBefore = creditAcc.balance;

  // Check if transaction should be executed or pending
  let status = 'successful';
  let statusCode = STATUS_CODES.AP00;
  let statusReason = PaymentMessages.TRANSACTION_SUCCESSFUL;

  if (parsed.execute_by) {
    // Check if date is in the future
    const targetDate = new Date(`${parsed.execute_by}'T00:00:00Z'}`);
    const now = new Date();
    const todayUTC = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));

    if (targetDate > todayUTC) {
      status = 'pending';
      statusCode = STATUS_CODES.AP02;
      statusReason = PaymentMessages.TRANSACTION_PENDING;
    }
  }

  // Execute only if successful (not pending)
  if (status === 'successful') {
    debitAcc.balance -= amount;
    creditAcc.balance += amount;
  }

  // Build response with proper account ordering
  const responseAccounts = buildResponseAccounts(
    accounts,
    parsed.debit_account,
    parsed.credit_account,
    debitBalanceBefore,
    creditBalanceBefore
  );

  return {
    type: parsed.type,
    amount,
    currency: parsed.currency,
    debit_account: parsed.debit_account,
    credit_account: parsed.credit_account,
    execute_by: parsed.execute_by,
    status,
    status_reason: statusReason,
    status_code: statusCode,
    accounts: responseAccounts,
  };
}

module.exports = {
  createFailedResponse,
  parseInstructionString,
  createUnparseableResponse,
  executeTransaction,
  validateParsedInstruction,
};
