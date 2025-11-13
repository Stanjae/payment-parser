/* eslint-disable prettier/prettier */
const { createHandler } = require('@app-core/server');
const parseInstruction = require('@app/services/payment-processor/parse-instruction');

module.exports = createHandler({
  path: '/payment-instructions',
  method: 'post',
  middlewares: [], // No middleware needed for this assessment

  async handler(rc, helpers) {
    // rc.body contains the POST payload
    const payload = rc.body;

    // Call the service
    const response = await parseInstruction(payload);

    // Determine HTTP status code
    const httpStatus =
      response.status === 'failed'
        ? helpers.http_statuses.HTTP_400_BAD_REQUEST
        : helpers.http_statuses.HTTP_200_OK;

    // Return response
    return {
      status: httpStatus,
      data: response,
    };
  },
});
