# Order flow plan

The new plan for Order, Job Work and Delivery, from Rohit's answers on 2026-12-26. It wins over older notes on these topics. Rohit asked to start building on 2026-12-26.

```mermaid
flowchart LR
  Order["Order: one yarn for one party"] -->|"Send"| JW["Job Work Challan: job worker or In-House"]
  NoOrder["Yarn sent without an order"] --> JW
  JW -->|"Return"| Good["Good cones"]
  JW -->|"Return"| Reject["Rejected cones"]
  Reject -->|"Combine and send again"| JW
  Good --> DC["Delivery Challan"]
  Order -.->|"Skip job work"| DC
  Direct["No order"] -.-> DC
```

## Confirmed by Rohit

### Orders

- One order is one yarn for one party, like one task: 100 cones of Red is ORD-1 and 100 cones of Yellow is ORD-2. Orders are never grouped.
- Several orders of one party are entered together, one row each. Every row is a separate order with its own number, and nothing shows that they were entered together.
- Order numbers are set up the way challan numbers are. Orders are never printed, so they have no name and no terms.
- Parties do not need the exact count. The good cones are sent, even if that is a little less than ordered.
- A Job Work Challan can be made directly from an order, by right-click for example. It records the order as sent and updates its progress.
- The job worker is chosen on the order.
- Every order has a party. Yarn we dye without a customer order goes straight to Job Work, with no order.
- The delivery address is chosen on the order, from the party's saved addresses.
- Quantity can be cones, kg, both or neither. Cones matter most, because dyeing batches are fixed by cone count, for example 80 or 100 depending on the job worker. Kg from customers is often rough.
- An order is finished when nothing is left to deliver, even if the count is a little short. Without a quantity, a person marks it finished. It can be reopened.
- An order is closed when the Delivery Challan is made. Automatic or manual closing is decided later.

### Job Work

- Sending is simple: a Job Work Challan with how much was sent. It needs a job worker, a denier, and cones or kg.
- One Job Work Challan can hold several colors, batches and orders. Making it must be easy.
- Orders with the same denier, color and job worker are sent together as one lot. The lot remembers how many cones are for each order.
- The cone count suggests past entries in its drop-down. No batch size is saved on the job worker.
- The challan itself is made and kept under Challans, where every challan lives. Job Work tracks the yarn. Rules: [spec.md](spec.md#challans-in-one-place).
- Returning is simple: mark it as returned, or optionally enter the returned cones or weight for each row or batch.
- Marking as returned closes the open job work. Counting is optional: a shortage in an uncounted return shows up when the order is packed and the Delivery Challan is made.
- When a return is counted and cones are missing, they stay pending until marked as lost.
- There is no return challan. Returning is a tick in the app, with optional cone count and weight.
- A Job Work Challan is made while weighing the yarn. Gross weight, tare, and the number of bags or boxes are typed in before it is sent.
- Job Work can be made without an order, including extra yarn sent in advance for a future order. Advance yarn can go out with no color, told later, or in a color chosen at the time.
- An order can use yarn already at a job worker. The user picks it.
- What is pending at each job worker shows inside Job Work, not on an analysis page.
- What was sent and what came back can be compared.
- In-house dyeing is not a separate module. Rohit adds a party named In-House and picks it as the job worker. The app has no built-in In-House option.

### Rejects and re-dyeing

- Rejected cones are easy to mark, with or without weight.
- Rejects from different batches can be combined and sent for re-dyeing together.
- The full re-dyeing history is easy to see.
- Rejected cones are only marked as rejected. The app does not track where they are kept.
- Re-dyeing follows the same normal process as any other send, with no extra steps. The Job Work Challan is optional.
- Re-dyeing is mostly in the same color, but the color and job worker can change.
- Re-dyed cones are not locked to the original order. Anyone can get them, in any color.
- Cones left over after a delivery are not tracked. They may be rejects nobody marked, cones held for re-dyeing, or scrap.

### Delivery

- A Delivery Challan can be made without an order or a job work return. It needs a party, a denier and a weight.
- One Delivery Challan can cover several orders of the same party.

### Lot and box numbers

- Lot and box numbers are both important.
- Each color batch gets its own lot number, so a challan with Red and Black has two lots. The number goes up by one and is suggested or filled in by the app.
- Each row is one box, weighed on its own. Box numbers go up by one and never restart on a new challan.
- One lot number stays with the batch the whole way: sent to the job worker, returned and delivered.
- Only the lot number is shared. Job Work Challan numbers, Delivery Challan numbers and box numbers are each their own count.

### Seeing the whole flow

- Progress is clear across Order, Sent to Job Work, Returned and Delivered.
- A full comparison shows ordered, delivered, lost, weight differences and rejected cones. It gets its own page, called Tracker for now.

### Parties

- A party can have many delivery addresses, such as an office, a factory and other places. Each company is its own party.
- An address is only the address itself, with no name or title. The party has no other address, city or state fields.
- The address chosen on a document is the one printed on it.

### Whole app

- Simple and flexible. Nearly every step is optional. This matters most: easy to use, and things make sense.
- The Match & Analysis page is removed once Job Work and the comparison replace it.
- No raw material or ready stock feature.
- The app has no built-in color such as Undyed. Rohit adds the colors he needs. A row without a color stays blank.
- No separate analysis section for now.

## Ideas for later

- A separate analysis section.
- Improve the design and app flow step by step.
- After the app is made: an MCP server, so an AI assistant can use the app with full access. It can make entries and challans, read and write data, and analyse it. Built for Masters so far: [AI connections](spec.md#ai-connections).

## Agreed from the sample screens

- **Making a Job Work Challan:** tick orders, then Send. The app fills in job worker, color, denier, cones, lot and box numbers. Only weights are typed. Add row copies the last box's cones.
- **Re-dyeing:** rejected cones show in one list inside Job Work. Tick them and the normal send form opens. They become a new lot. A reject can be removed from the list, for example when sold as scrap.

## Build order

1. Parties with many addresses, and the new order form.
2. Job Work: send by lot and box, mark returned, rejects and re-dyeing. Order progress for each row.
3. Orders row by row, with actions on a row and on ticked rows.
4. Delivery Challan from returned lots, and finishing order rows.
5. Tracker, then remove Match & Analysis.
