const axios = require('axios');

// Simulate mobile money payment processing
exports.processMobileMoneyPayment = async (paymentDetails) => {
  try {
    // In production, integrate with actual mobile money API
    const { amount, mobileMoneyNumber, provider, pin } = paymentDetails;

    // Simulate API call to mobile money provider
    // const response = await axios.post(`${process.env.MOBILE_MONEY_BASE_URL}/payments`, {
    //   amount,
    //   subscriberNumber: mobileMoneyNumber,
    //   provider,
    //   pin,
    //   reference: paymentDetails.reference
    // }, {
    //   headers: {
    //     'Authorization': `Bearer ${process.env.MOBILE_MONEY_API_KEY}`,
    //     'Content-Type': 'application/json'
    //   }
    // });

    // For demo purposes, simulate successful payment
    if (pin && pin.length === 4) {
      return {
        success: true,
        reference: `MM_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
        message: 'Payment processed successfully'
      };
    } else {
      return {
        success: false,
        message: 'Invalid PIN or payment failed'
      };
    }
  } catch (error) {
    console.error('Mobile money payment error:', error);
    return {
      success: false,
      message: 'Mobile money service temporarily unavailable'
    };
  }
};