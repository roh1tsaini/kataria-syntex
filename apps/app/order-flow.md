# Order flow plan

The new plan for Order, Job Work and Delivery, from Rohit's answers on 2026-12-26. It wins over older notes on these topics. Nothing here is built yet.

```mermaid
flowchart LR
  Order["Order: one party, many rows"] -->|"Send"| JW["Job Work Challan: job worker or In-House"]
  Own["Own batch or advance yarn, no order"] --> JW
  JW -->|"Return"| Good["Good cones"]
  JW -->|"Return"| Reject["Rejected cones"]
  Reject -->|"Combine and send again"| JW
  Good --> DC["Delivery Challan"]
  Order -.->|"Skip job work"| DC
  Direct["No order"] -.-> DC
```

## Confirmed by Rohit

### Orders

- One order has one party and many rows, for example 100 cones of Red and 100 cones of Yellow.
- Order rows are also shown as separate entries, each with its party. Orders opens row by row, with a switch to full orders.
- Parties do not need the exact count. The good cones are sent, even if that is a little less than ordered.
- A Job Work Challan can be made directly from a row, by right-click for example. It records the row as sent and updates the order's progress.
- The job worker is chosen on the order.
- An order can be for a customer, or a batch can be run for ourselves.
- Quantity can be cones, kg or both. Cones matter most, because dyeing batches are fixed by cone count, for example 80 or 100 depending on the job worker. Kg from customers is often rough.
- An order is closed when the Delivery Challan is made. Automatic or manual closing is decided later.

### Job Work

- Sending is simple: a Job Work Challan with how much was sent. It needs a job worker, a denier, and cones or kg.
- One Job Work Challan can hold several colors, batches and orders. Making it must be easy.
- The cone count suggests past entries in its drop-down. No batch size is saved on the job worker.
- Returning is simple: mark it as returned, or optionally enter the returned cones or weight for each row or batch.
- Marking as returned closes the open job work. Counting is optional: a shortage in an uncounted return shows up when the order is packed and the Delivery Challan is made.
- When a return is counted and cones are missing, they stay pending until marked as lost.
- Job Work can be made without an order, including extra yarn sent in advance for a future order. Advance yarn can be undyed, with the color told later, or dyed in a color chosen at the time.
- An order row can use yarn already at a job worker. The user picks it.
- What is pending at each job worker shows inside Job Work, not on an analysis page.
- What was sent and what came back can be compared.
- In-house dyeing is not a separate module. In-House is picked as the job worker and can be filtered.

### Rejects and re-dyeing

- Rejected cones are easy to mark, with or without weight.
- Rejects from different batches can be combined and sent for re-dyeing together.
- The full re-dyeing history is easy to see.
- Rejected cones are usually with us, sometimes at the job worker.
- Sending for re-dyeing can be done with or without a Job Work Challan.
- Re-dyeing is mostly in the same color, but the color and job worker can change.
- Re-dyed cones can go to the same order or be sold to someone else.

### Delivery

- A Delivery Challan can be made without an order or a job work return. It needs a party, a denier and a weight.

### Seeing the whole flow

- Progress is clear across Order, Sent to Job Work, Returned and Delivered.
- A full comparison shows ordered, delivered, lost, weight differences and rejected cones. It may get its own page.

### Whole app

- Simple and flexible. Nearly every step is optional. This matters most: easy to use, and things make sense.
- The Match & Analysis page is removed once Job Work and the comparison replace it.
- No raw material or ready stock feature.
- No separate analysis section for now.

## Ideas for later

- A separate analysis section.
- Improve the design and app flow step by step.

## Suggested, waiting for Rohit

- **Finishing a short row:** the Delivery Challan has a "Row finished" switch. It is on when nothing is left with a job worker or waiting to be delivered, and off otherwise. For an uncounted return, the app asks.
- **Uncounted return:** shows as "Returned, not counted". After delivery, the difference between sent and delivered shows as "short".
- **Making a Job Work Challan:** tick rows in Orders, then Send. The app groups them by job worker and fills in one challan for each.
- **Re-dyed cones:** they keep the original order as a suggestion, but can be delivered to any party.
- **Rejects:** marked "With us" unless changed to "At job worker".

## Open questions

- Can one Delivery Challan cover several orders of the same party?
- Are lot and box numbers needed on challans?
- What happens to good cones left over after a row is finished?
