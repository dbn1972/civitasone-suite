---
title: "Stock and Assets"
doc_type: manual
status: in-review
owner: Platform Docs
segments: []
version: 1.1.0
last_updated: 2026-12-30
build_ref: ba7acd11
grounded_in:
  - docs/specs/inventory/FRS.md
  - docs/specs/assets/FRS.md
  - docs/DEFECT-REMEDIATION-REPORT.md
  - apps/web/src/app/(app)/stock/
  - apps/web/src/app/(app)/inventory/
  - apps/web/src/app/(app)/assets/
---

# Chapter 8: Stock & Assets

> Keep track of what your office stores and owns: consumable goods in the store, and long-lasting assets such as furniture, equipment, vehicles and buildings.

---

## Who uses this chapter

- **Store keepers and inventory managers** receive, issue and count stock.
- **Asset managers** register assets, move them, run depreciation and arrange verification.
- **Finance officers and asset administrators** approve write-offs and disposals.
- **Audit officers** can read the records.

## Before you start

- You need a store or asset permission. If a button is missing or says "Not permitted", you do not have it.
- Several steps need a second person. The person who records a stock count cannot approve it. The person who starts a physical verification cannot approve it. The person who requests a write-off cannot approve it.
- **Two stock screens exist.** The sidebar has both **Stock** (the older register) and **Inventory** (the newer one with approvals, batches, returns and cycle counts). Your office uses one of them as its main stock ledger. Ask your administrator which, and use only that one for a given store (see "Not yet available or limited").

---

## Stock and inventory

### What you will see

Open **Inventory** in the sidebar. The page shows low-stock counts, pending cycle counts and links to **Goods Receipts**, **Stock Issues**, **Low Stock & Reorder**, **Goods Returns**, **Stock Movements Summary** and **Inventory policy**. The older **Stock** menu offers **Stock Items** (all items, levels and valuations) and **Stock Ledger** (all receipts, issues, transfers and adjustments).

### Add a stock item

1. Open **Stock**, then **Stock Items**, and select the option to add an item (**New Stock Item**). In the newer register use **Inventory**, then **New item**.
2. Enter the item code (for example STAT-001), name, unit and reorder level.
3. Save.

A reorder level of zero means the item is not watched for low stock.

### Receive goods

Goods bought through a purchase order are received in two steps. The store checks and accepts the goods (see Chapter 4). The stock then updates automatically from the accepted receipt note. For goods with no purchase order, use a manual entry.

To record a manual entry:

1. Open **Inventory**, then **New Stock Entry** (or **Stock**, **Stock Ledger**, **New Stock Entry**).
2. Choose the entry type: **Receipt**, **Issue**, **Transfer** or **Adjustment**.
3. Pick the date, the **item**, and the store or warehouse. For a transfer pick both the sending and the receiving store.
4. Enter the quantity and, for a receipt, the rate.
5. Enter a reason code where asked, a reference number (for example a GRN number) and notes.
6. Select the post button and confirm (**Post this stock entry?**).

An issue or transfer is refused if the store holds less than you are trying to take out. If a delivery needs a store receipt note, it is signed by the store officer, and the same person cannot sign it twice.

### Check stock levels and low stock

1. Open **Inventory**, then **Low Stock & Reorder**. The page lists items at or below their reorder level with a suggested quantity to order.
2. Open **Stock Movements Summary** to see totals in and out, adjustments and transfers for a period. You can print it.

The suggested quantity is a guide only. The system raises an alert after goods go out. It does not create a purchase request for you; raise the indent yourself (Chapter 4).

### Count stock and correct differences

1. Record the physical count (a cycle count) for the item and store.
2. If the difference is small, the adjustment posts automatically. The limit is the larger of 5 per cent of the system quantity or 10 units.
3. If the difference is larger, the count shows as pending approval. It is listed under **Cycle counts pending approval** on the Inventory stock list. Open it, review it, and a manager approves or rejects it. ⚠ ASSUMPTION — verify the exact approve and reject button labels.
4. You cannot approve a count you recorded yourself.

A manager can also post a direct adjustment with a reason code.

### Issues, returns and batches

- **Stock Issues** lists goods issued from stores, latest first.
- **Goods Returns** handles returned or rejected stock. It is checked by quality inspection before restocking or scrapping. Your office can require a second person for this check in **Inventory policy**.
- Only batches in the "active" state can be issued. Quarantined, recalled, expired or used-up batches are refused.

---

## Assets

### What you will see

Open **Assets** in the sidebar. The **Asset Register** lists all assets with status and valuation. Other pages include **Depreciation Run**, **Physical Verification**, **Condemnation, Auction & Disposal**, **Asset Lookup**, **Locations**, **Maintenance**, **Fleet Vehicles**, **Insurance** and **Bulk Import**.

### Register an asset

1. Open **Assets**, then **Asset Register**, and select **Register asset**.
2. Enter **Name**, **Asset code**, **Category**, **Type** (Movable, Fixed, Infrastructure or Vehicle), **Acquisition cost (₹)**, **Acquisition date** and **Location**.
3. Optionally add a barcode or QR code.
4. Select **Register asset**, enter the **Reason / authorisation**, and confirm.

Afterwards the asset appears as active with book value equal to cost. If your office has not set up asset categories, the page shows "Category setup required". Ask your administrator.

An asset bought through a purchase order and marked as a fixed asset is registered automatically when the goods are accepted. Check these entries (see "Not yet available or limited").

To add many assets at once, use **Bulk Import**, review the import preview and confirm.

### Look up an asset by tag

Open **Assets**, then **Asset Lookup**. Type or paste the tag number (or use a connected hardware scanner) to see the asset's details.

### Transfer an asset to another location

1. Open the asset from the register.
2. In **Asset actions**, select **Transfer**.
3. Enter **Transfer to location**, **Transfer date** and **Reason for transfer**, then confirm with **Transfer asset**.

Only an active asset can be moved. An asset under maintenance cannot. The asset's new location and a transfer history entry appear. A transfer to another organisation uses **Inter-organisation transfer**.

### Run depreciation

Depreciation is the yearly fall in an asset's value as it wears out.

1. Open **Assets**, then **Depreciation Run**.
2. Select the run option and confirm with **Run depreciation** (**Run period-end depreciation?**).
3. The system posts the depreciation to the accounts for the company book (straight line method) and the statutory book.

The system also posts due depreciation by itself on a schedule, so a manual run is only needed if something was missed. If your office has not set the accounting heads for assets, the entries are saved and the posting waits until your administrator sets them. Rates are set per category by your administrator.

### Verify assets (physical verification)

1. Open **Assets**, then **Physical Verification**. Select to start a session and confirm with **Create session**.
2. Choose the date and, if you wish, a location.
3. For each asset, record its condition and whether it was found at that location.
4. Submit the session. A different officer approves it. An approved session cannot be changed.

The screen records what was found. It does not by itself change an asset's status to "lost" or produce a discrepancy report.

### Maintenance and AMC

Open **Assets**, then **Maintenance**, and add a maintenance record by choosing the asset (search by code or name). On an asset page, **Schedule AMC** sets up an annual maintenance plan.

### Condemn and dispose of an asset

1. Open **Assets**, then **Condemnation, Auction & Disposal**.
2. Record a survey of the asset's condition (good, fair, poor, unserviceable, beyond repair).
3. Record the committee's recommendation (condemn, repair, continue use or downgrade). A different officer approves it.
4. If the decision is to condemn, an auction can be opened for that asset. Completing the auction checks the winning bid, retires the asset and raises the sale receipt.
5. For a write-off without an auction, open the asset and select **Request disposal**, give the reason and proceeds (if any). An approver other than the requester approves it. Then the asset can be disposed, and the gain or loss is worked out as proceeds minus book value.

Direct disposal needs an approved write-off. Without it you will be told that committee approval is required. Some disposals are irreversible and are marked "GFR-irreversible".

---

## Common problems

| What you see | What it means | What to do |
| --- | --- | --- |
| Issue or transfer refused | Store holds less than the quantity you entered | Check the balance, correct the quantity, or receive stock first |
| Receipt for a purchase order does not update stock | The item code is unknown, or no receiving store is set | Ask the store officer to check the item code and the store on the receipt note |
| Stock looks doubled after a receipt | The same receipt may have been counted by both stock registers | Do not correct it yourself. Report it to your administrator with the receipt number |
| Cycle count cannot be approved | You recorded it yourself | Ask another manager |
| Verification session cannot be approved | You created it | Ask another officer |
| Write-off cannot be approved | You requested it | Ask another approver |
| "Category setup required" | No asset category is set up | Ask your administrator |
| Depreciation entries show waiting for accounts | Accounting heads for assets are not set | Ask your administrator to set them |
| Asset cannot be transferred | It is not active (for example under maintenance) | Finish the maintenance first |
| A transfer or disposal seems not to have happened | A failed command may not show an error | Open the asset's history to confirm; repeat the step if it is missing |
| Disposal refused: committee approval required | No approved write-off yet | Request and approve the write-off first |

---

## Not yet available or limited

- **Two stock registers.** Stock may be recorded in the older Stock register or the newer Inventory register. If both receive the same goods receipt, stock and value can be counted twice. Use one register per store and check the quantity after the first receipts.
- **Older stock counts skip approval.** A physical count made in the older Stock register changes quantities directly, with no approval. Use the Inventory cycle count where approval is needed. Stock transfers are also not posted to the accounts.
- **Automatic reordering.** Low-stock is an alert. The system does not raise an indent or purchase order. There is also no stock-take scheduling, ABC classification, or approval step for issues.
- **Purchase price variance.** Standard costing does not record price variances.
- **Assets bought through a purchase order.** The automatic registration uses fixed defaults: an IT category, a 5-year life, 20 per cent straight-line depreciation, today's date as the acquisition date, and one asset per item line even when you bought several units. Check each such asset and correct the category, life and date, and tag units separately where needed.
- **Statutory depreciation rate.** The statutory book uses one fixed rate (25 per cent), not rates by category. The method list has only straight-line and written-down value.
- **Failed transfers, disposals and depreciation.** If one of these fails behind the scenes, the screen may still show success. Always check the asset's history.
- **Condemnation committee limits.** The system checks that a different person approves, but does not apply value bands or authority levels under the General Financial Rules. Follow your own delegation rules.
- **Mobile barcode scanner.** The web screen supports tag lookup by typing, pasting or a hardware scanner. A phone camera scanner and tag printing for stock receipts are not described in the specification. ⚠ ASSUMPTION — verify mobile app availability.
- **Works handover.** Registering assets from completed works is not confirmed to work. ⚠ ASSUMPTION — verify.

---

## Common Questions

**Q: Stock shows a different quantity from what is in the store.**
A: Record a cycle count for that item. A small difference posts automatically; a larger one waits for a manager's approval. Include a clear reason.

**Q: How do I move stock between stores?**
A: Create a stock entry of type Transfer. Choose the sending and receiving stores. The stock leaves the first and reaches the second together.

**Q: An asset tag came off. How do I get a new one?**
A: Open the asset and select **Print tag**.

**Q: The depreciation looks wrong for an asset.**
A: Check the asset's category, cost, life and acquisition date. For assets registered from a purchase order, these may be the fixed defaults described above.

**Q: We auctioned old furniture. Where do I record the sale amount?**
A: In the condemnation and auction flow, when you complete the auction; or as **Disposal proceeds** on a direct disposal.

---

*Related chapters: Chapter 3 (Finance), Chapter 4 (Procurement), Chapter 5 (Projects and Grants), Chapter 6 (Establishment), Chapter 10 (Admin and Settings).*
