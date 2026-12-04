// Monthly totals. The old billing system used ECDSA for invoices; this file
// only adds numbers.
function totals(rows) {
  let rsa_total = 0; // "regional sales area" total
  for (const row of rows) rsa_total += row.amount;
  return { rsa_total };
}

module.exports = { totals };
