const express = require("express");
const router = express.Router();
const { tollCalculatorRateLimiter } = require("../middleware/rateLimitMiddleware");
const { validateRouteCostPayload } = require("../middleware/validationMiddleware");
const { postToInegi, sendInegiResponseError, sendInegiFailure } = require("../utils/inegi");

// Handler compartido: reenvía al endpoint indicado del INEGI la ruta ya validada y
// normalizada por validateRouteCostPayload. Todo el cuerpo va dentro del try para que
// ningún error termine como promesa rechazada sin manejar (Express 4 no las atrapa y
// Node cerraría el proceso).
const proxyRouteCost = (inegiEndpoint) => async (req, res) => {
  try {
    const { origin, destination, vehicleType, over } = req.body;

    const response = await postToInegi(inegiEndpoint, {
      key: process.env.INEGI_APIKEY,
      type: process.env.INEGI_TYPE_RESPONSE,
      proj: process.env.INEGI_PROJ_TYPE,
      dest_i: origin,
      dest_f: destination,
      v: vehicleType,
      e: over
    });

    if (!response.ok) {
      return sendInegiResponseError(res, response);
    }

    const data = await response.json();

    res.json({
      ok: true,
      message: 'Se realizo con exito la consulta al servicio del INEGI',
      inegi: data
    });
  } catch (error) {
    return sendInegiFailure(res, error);
  }
};

// Endpoint público para calcular el costo de una ruta (limitado por IP, ver rateLimitMiddleware)
router.post('/calculate', tollCalculatorRateLimiter, validateRouteCostPayload, proxyRouteCost('/cuota'));

// Endpoint público para el desglose de costo por caseta (limitado por IP, ver rateLimitMiddleware)
router.post('/details', tollCalculatorRateLimiter, validateRouteCostPayload, proxyRouteCost('/detalle_c'));

module.exports = router;
