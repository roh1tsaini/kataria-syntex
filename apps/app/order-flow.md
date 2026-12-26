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
- Order rows are also shown as separate entries, each with its party.
- A Job Work Challan can be made directly from a row, by right-click for example. It records the row as sent and updates the order's progress.
- The job worker is chosen on the order.
- An order can be for a customer, or a batch can be run for ourselves.
- Quantity can be cones, kg or both. Cones matter most, because dyeing batches are fixed by cone count, for example 80 or 100 depending on the job worker. Kg from customers is often rough.
- An order is closed when the Delivery Challan is made. Automatic or manual closing is decided later.

### Job Work

- Sending is simple: a Job Work Challan with how much was sent.
- Returning is simple: mark it as returned, or optionally enter the returned cones or weight for each row or batch.
- Job Work can be made without an order, including extra yarn sent in advance for a future order.
- What is pending at each job worker shows inside Job Work, not on an analysis page.
- What was sent and what came back can be compared.
- In-house dyeing is not a separate module. In-House is picked as the job worker and can be filtered.

### Rejects and re-dyeing

- Rejected cones are easy to mark, with or without weight.
- Rejects from different batches can be combined and sent for re-dyeing together.
- The full re-dyeing history is easy to see.

### Delivery

- A Delivery Challan can be made without an order or a job work return.

### Seeing the whole flow

- Progress is clear across Order, Sent to Job Work, Returned and Delivered.
- A full comparison shows ordered, delivered, lost, weight differences and rejected cones.

### Whole app

- Simple and flexible. No forced steps.
- No raw material or ready stock feature.
- No separate analysis section for now.

## Ideas for later

- A separate analysis section.
- Improve the design and app flow step by step.

## Waiting for Rohit

- Which steps matter enough to show when they are skipped.
- What marking a batch as returned means when no count is entered.
- Where rejected cones are kept, and how re-dyed cones go back to orders.
- Whether advance yarn is dyed or undyed, and how it is used for a later order.
- Usual batch size for each job worker.
- What must be filled in on each challan.
- What happens to a row that is delivered short.
- When missing cones count as lost.
- What happens to the Match & Analysis page.
