/** The sticky column labels, shared by the loaded and the loading list. */
export function OrderRowsHeader() {
  return (
    <div className="order-rows-header-row" role="row">
      <span role="columnheader" aria-label="Select" />
      <span role="columnheader">Item / party</span>
      <span role="columnheader" className="order-rows-header-num">
        Ordered
      </span>
      <span role="columnheader" className="order-rows-header-num">
        Sent
      </span>
      <span role="columnheader" className="order-rows-header-num">
        Returned
      </span>
      <span role="columnheader" className="order-rows-header-num">
        Delivered
      </span>
      <span role="columnheader">Status</span>
      <span role="columnheader">Worker / due</span>
      <span role="columnheader" className="order-rows-header-actions">
        Actions
      </span>
    </div>
  );
}
