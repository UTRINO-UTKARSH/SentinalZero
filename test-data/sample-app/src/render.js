// Renders a payment receipt from a template the merchant can customise.
const _ = require('lodash')

function renderReceipt(merchantTemplate, payment) {
  // merchantTemplate comes from the merchant settings page (user input)
  const compiled = _.template(merchantTemplate)
  return compiled({ amount: payment.amount, currency: payment.currency, id: payment.id })
}

function mergeSettings(defaults, userSettings) {
  return _.merge({}, defaults, userSettings)
}

module.exports = { renderReceipt, mergeSettings }
