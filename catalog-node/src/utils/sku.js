const SKU_PATTERN = /^[A-Z0-9-]{3,32}$/

function normalizeSku (sku) {
  return sku ? sku.trim().toUpperCase() : ''
}

function validateSku (rawSku) {
  const sku = normalizeSku(rawSku)
  return {
    sku,
    valid: SKU_PATTERN.test(sku),
  }
}

module.exports = {
  normalizeSku,
  validateSku,
}
