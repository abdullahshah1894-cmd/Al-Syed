const express = require("express");
const router = express.Router();
const ledgerController = require("../controllers/ledgerController");

router.get("/", ledgerController.getLedgerEntries);
router.post("/", ledgerController.addLedgerEntry);
router.post("/batch", ledgerController.saveLedgerBatch);
router.post("/replace-stock", ledgerController.replaceStock);
router.post("/opening", ledgerController.setOpeningBalance);
router.put("/:id", ledgerController.updateLedgerEntry);
router.delete("/:id", ledgerController.deleteLedgerEntry);

module.exports = router;
