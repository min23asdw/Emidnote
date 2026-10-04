/**
 * Ticker → GICS sector for the Sector breakdown (spec §6.2 #11). A static, bundled starting point covering widely
 * held US tickers; anything missing shows as "Unknown". (Spec: a Dime monthly statement's sector should win once
 * the statement parser lands, and users will be able to edit this.)
 */
export type Sector =
  | 'Technology'
  | 'Communication'
  | 'ConsumerDiscretionary'
  | 'ConsumerStaples'
  | 'Energy'
  | 'Financials'
  | 'HealthCare'
  | 'Industrials'
  | 'Materials'
  | 'RealEstate'
  | 'Utilities'
  | 'Fund';

const S: Record<Sector, string> = {
  Technology:
    'AAPL MSFT NVDA AVGO ORCL CRM ADBE AMD INTC CSCO QCOM TXN IBM NOW INTU AMAT MU LRCX KLAC ADI SNPS CDNS PANW CRWD ' +
    'FTNT PLTR SHOP SNOW NET DDOG ZS MDB TEAM WDAY ANET MRVL SMCI DELL HPQ HPE ARM TSM ASML SAP SONY UBER ' +
    'APP MSTR IONQ RGTI QBTS SOUN AI PATH U OKTA TWLO DOCU ZM ON MCHP NXPI STX WDC',
  Communication: 'GOOGL GOOG META NFLX DIS CMCSA T VZ TMUS SPOT RDDT PINS SNAP RBLX EA TTWO WBD PARA BIDU SE',
  ConsumerDiscretionary:
    'AMZN TSLA HD MCD NKE SBUX LOW BKNG TJX CMG LULU MAR ABNB RIVN LCID GM F BABA JD PDD NIO XPEV LI MELI CPNG ' +
    'DASH ETSY EBAY ROST ORLY AZO YUM DPZ TGT RACE TM HMC',
  ConsumerStaples: 'WMT COST PG KO PEP PM MO MDLZ CL KMB GIS KHC STZ MNST KDP EL HSY TSN SYY KR DG DLTR',
  Energy: 'XOM CVX COP SLB EOG OXY PSX MPC VLO KMI WMB OKE HAL BP SHEL TTE ENB',
  Financials:
    'BRK.B JPM V MA BAC WFC GS MS C SCHW AXP BLK SPGI CB PGR MMC PYPL COF USB PNC TFC HOOD SOFI COIN NU AFRM ' +
    'SQ XYZ ICE CME MCO AIG MET PRU ALL TRV',
  HealthCare:
    'LLY UNH JNJ ABBV MRK PFE TMO ABT DHR AMGN BMY GILD ISRG VRTX REGN CVS ELV CI HCA MDT SYK BSX ZTS NVO AZN ' +
    'MRNA BNTX HIMS DXCM IDXX',
  Industrials:
    'GE CAT BA HON UNP UPS RTX LMT DE ADP MMM GD NOC CSX NSC FDX WM EMR ITW ETN PH JCI CARR OTIS DAL UAL AAL ' +
    'LUV RKLB JOBY ACHR SBLK ZIM',
  Materials: 'LIN APD SHW ECL FCX NEM NUE DOW DD ALB MP VALE RIO BHP',
  RealEstate: 'PLD AMT EQIX CCI PSA O SPG WELL DLR VICI AVB EQR',
  Utilities: 'NEE DUK SO D AEP EXC SRE XEL PCG ED VST CEG NRG OKLO SMR',
  Fund:
    'SPY VOO IVV VTI QQQ QQQM DIA IWM VEA VWO VXUS SCHD VYM JEPI JEPQ VGT XLK SMH SOXX ARKK TLT IEF SHY BND AGG ' +
    'GLD IAU SLV TQQQ SQQQ SOXL SOXS SPLG VT',
};

const MAP = new Map<string, Sector>();
for (const [sector, list] of Object.entries(S) as [Sector, string][]) {
  for (const t of list.split(/\s+/).filter(Boolean)) MAP.set(t, sector);
}

/** Sector of a ticker; options use their underlying (the OCC root). */
export function sectorOf(symbol: string, underlying?: string): Sector | null {
  return MAP.get((underlying ?? symbol).toUpperCase()) ?? null;
}
