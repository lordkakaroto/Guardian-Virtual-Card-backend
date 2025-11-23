// Generate random card number (Visa format)
exports.generateCardNumber = () => {
  let cardNumber = '4'; // Visa starts with 4
  for (let i = 0; i < 15; i++) {
    cardNumber += Math.floor(Math.random() * 10);
  }
  return cardNumber;
};

// Generate CVV
exports.generateCVV = () => {
  return Math.floor(100 + Math.random() * 900).toString();
};

// Generate expiry date (3 years from now)
exports.generateExpiry = () => {
  const date = new Date();
  date.setFullYear(date.getFullYear() + 3);
  const month = (date.getMonth() + 1).toString().padStart(2, '0');
  const year = date.getFullYear().toString().substr(-2);
  return `${month}/${year}`;
};