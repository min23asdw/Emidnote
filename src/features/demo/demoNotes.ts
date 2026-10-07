/**
 * The demo portfolio (fake data only): what the demo confirmation notes contain. Kept as data so the note builder
 * script and the tax records added after the import tell the same story.
 */
export interface DemoRow {
  orderId: string;
  settle: string;
  type: 'BUY' | 'SEL' | 'REW';
  symbol: string;
  mic: string;
  units: string;
  price: string;
}

export interface DemoNote {
  note: { inv: string; effective: string; issue: string; fx: string; asOf: string; discount?: boolean };
  rows: DemoRow[];
  /** A misprinted total, so the Review page has one item to decide. */
  misprint?: true;
}

export const DEMO_NOTES: DemoNote[] = [
  {
    note: {
      inv: 'DIMEOS20240910000301',
      effective: '09/09/2024',
      issue: '10/09/2024',
      fx: '33.8000',
      asOf: '09 September 2024',
      discount: false,
    },
    rows: [
      { orderId: '610001', settle: '10/09/2024', type: 'BUY', symbol: 'VOO', mic: 'ARCX', units: '2', price: '505.20' },
      {
        orderId: '610002',
        settle: '10/09/2024',
        type: 'BUY',
        symbol: 'MSFT',
        mic: 'XNAS',
        units: '3',
        price: '405.10',
      },
      { orderId: '610003', settle: '10/09/2024', type: 'BUY', symbol: 'KO', mic: 'XNYS', units: '10', price: '70.30' },
    ],
  },
  {
    note: {
      inv: 'DIMEOS20241115000302',
      effective: '14/11/2024',
      issue: '15/11/2024',
      fx: '34.6000',
      asOf: '14 November 2024',
      discount: false,
    },
    rows: [
      {
        orderId: '620001',
        settle: '15/11/2024',
        type: 'BUY',
        symbol: 'NVDA',
        mic: 'XNAS',
        units: '15',
        price: '141.00',
      },
      { orderId: '620002', settle: '15/11/2024', type: 'BUY', symbol: 'TSM', mic: 'XNYS', units: '4', price: '190.50' },
      {
        orderId: '620003',
        settle: '15/11/2024',
        type: 'REW',
        symbol: 'AAPL',
        mic: 'XNAS',
        units: '0.05',
        price: '225.00',
      },
    ],
  },
  {
    note: {
      inv: 'DIMEOS20250305000303',
      effective: '04/03/2025',
      issue: '05/03/2025',
      fx: '34.1000',
      asOf: '04 March 2025',
    },
    rows: [
      { orderId: '630001', settle: '05/03/2025', type: 'BUY', symbol: 'VOO', mic: 'ARCX', units: '1', price: '530.00' },
      {
        orderId: '630002',
        settle: '05/03/2025',
        type: 'BUY',
        symbol: 'GOOGL',
        mic: 'XNAS',
        units: '5',
        price: '172.40',
      },
    ],
  },
  {
    note: {
      inv: 'DIMEOS20250820000304',
      effective: '19/08/2025',
      issue: '20/08/2025',
      fx: '33.2000',
      asOf: '19 August 2025',
    },
    rows: [
      {
        orderId: '640001',
        settle: '20/08/2025',
        type: 'SEL',
        symbol: 'NVDA',
        mic: 'XNAS',
        units: '10',
        price: '182.30',
      },
      {
        orderId: '640002',
        settle: '20/08/2025',
        type: 'BUY',
        symbol: 'MSFT',
        mic: 'XNAS',
        units: '1',
        price: '512.00',
      },
    ],
  },
  {
    note: {
      inv: 'DIMEOS20260212000305',
      effective: '11/02/2026',
      issue: '12/02/2026',
      fx: '33.7000',
      asOf: '11 February 2026',
    },
    rows: [
      { orderId: '650001', settle: '12/02/2026', type: 'BUY', symbol: 'TSM', mic: 'XNYS', units: '2', price: '240.00' },
      { orderId: '650002', settle: '12/02/2026', type: 'BUY', symbol: 'VOO', mic: 'ARCX', units: '1', price: '590.00' },
    ],
  },
  {
    note: {
      inv: 'DIMEOS20260515000306',
      effective: '14/05/2026',
      issue: '15/05/2026',
      fx: '32.9000',
      asOf: '14 May 2026',
    },
    rows: [
      { orderId: '660001', settle: '15/05/2026', type: 'SEL', symbol: 'KO', mic: 'XNYS', units: '10', price: '72.10' },
      {
        orderId: '660002',
        settle: '15/05/2026',
        type: 'SEL',
        symbol: 'GOOGL',
        mic: 'XNAS',
        units: '2',
        price: '205.30',
      },
    ],
  },
  {
    note: {
      inv: 'DIMEOS20260602000399',
      effective: '01/06/2026',
      issue: '02/06/2026',
      fx: '32.6000',
      asOf: '01 June 2026',
    },
    rows: [
      {
        orderId: '670001',
        settle: '02/06/2026',
        type: 'BUY',
        symbol: 'AAPL',
        mic: 'XNAS',
        units: '0.25',
        price: '200.10',
      },
    ],
    misprint: true,
  },
];
