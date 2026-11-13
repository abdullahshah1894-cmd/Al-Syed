const express = require("express");
const router = express.Router();
const dealerController = require("../controllers/dealerController");

router.get("/", dealerController.getDealers);
router.post("/", dealerController.createDealer);
router.put("/:id", dealerController.updateDealer);
router.delete("/:id", dealerController.deleteDealer);

router.post("/:id/purchases", dealerController.addPurchase);
router.post("/:id/sales", dealerController.addSale);
router.post("/:id/payments", dealerController.addPayment);
router.post("/:id/replace", dealerController.addReplace);

router.put("/transactions/:txId", dealerController.updateTransaction);
router.delete("/transactions/:txId", dealerController.deleteTransaction);

module.exports = router;
