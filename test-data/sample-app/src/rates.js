const axios = require('axios')

async function fetchRate(currency) {
  const res = await axios.get(`https://rates.example.com/latest/${currency}`)
  return res.data.rate
}

module.exports = { fetchRate }
