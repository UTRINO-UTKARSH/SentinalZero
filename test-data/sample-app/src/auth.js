const jwt = require('jsonwebtoken')

const SIGNING_KEY = process.env.JWT_SECRET

// Verifies the session token sent by the wallet app
function verifySession(token) {
  try {
    return jwt.verify(token, SIGNING_KEY)
  } catch (err) {
    return null
  }
}

function issueSession(userId) {
  return jwt.sign({ sub: userId }, SIGNING_KEY, { expiresIn: '1h' })
}

module.exports = { verifySession, issueSession }
