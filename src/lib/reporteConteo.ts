// Reporte PDF del conteo de almacén (se genera en el navegador, no toca la BD).

export type FilaReporte = {
  codigo: string;
  imei: string;
  talla: string;
  nombre: string;
  extra?: string;
};

export type DatosReporte = {
  iniciadoEl: number | null;
  filtroImei: string;
  verificadas: FilaReporte[];
  agregadas: FilaReporte[]; // se sumaron al stock durante el conteo (creadas o regresadas)
  fueraDeLugar: FilaReporte[];
  noExisten: { codigo: string; nota: string }[];
  faltan: FilaReporte[]; // el sistema las tiene en almacén pero no se escanearon
};

function fechaHora(ms: number) {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export async function descargarReporteConteo(d: DatosReporte) {
  const { jsPDF } = await import("jspdf");
  const { autoTable } = await import("jspdf-autotable");
  const doc = new jsPDF({ unit: "pt", format: "a4" });
  const ancho = doc.internal.pageSize.getWidth();
  const margen = 36;

  doc.setFont("helvetica", "bold");
  doc.setFontSize(16);
  doc.text("Reporte de conteo de almacén", margen, 44);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.setTextColor(100);
  const ahora = Date.now();
  doc.text(
    `Inicio del conteo: ${d.iniciadoEl ? fechaHora(d.iniciadoEl) : "—"}   ·   Generado: ${fechaHora(ahora)}`,
    margen,
    60
  );
  if (d.filtroImei) doc.text(`Solo producto (IMEI): ${d.filtroImei}`, margen, 72);
  doc.setTextColor(0);

  const resumen: [string, number][] = [
    ["Verificadas (estaban en stock y se escanearon)", d.verificadas.length],
    ["Agregadas al stock durante el conteo", d.agregadas.length],
    ["Fuera de lugar (escaneadas pero el sistema no las tenía en almacén)", d.fueraDeLugar.length],
    ["No existían en el sistema", d.noExisten.length],
    ["Faltan / sobran en el sistema (en stock y no escaneadas)", d.faltan.length],
  ];
  autoTable(doc, {
    startY: d.filtroImei ? 82 : 72,
    head: [["Resumen", "Cantidad"]],
    body: resumen.map(([a, b]) => [a, String(b)]),
    theme: "grid",
    styles: { fontSize: 9 },
    headStyles: { fillColor: [51, 65, 85] },
    columnStyles: { 1: { halign: "right", cellWidth: 70 } },
    margin: { left: margen, right: margen },
  });

  const cabeza = ["QR", "IMEI", "Talla", "Producto", "Detalle"];
  const seccion = (titulo: string, color: [number, number, number], filas: FilaReporte[], vacio: string) => {
    const last = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable;
    const y = (last?.finalY ?? 80) + 22;
    if (y > doc.internal.pageSize.getHeight() - 80) doc.addPage();
    const yy = y > doc.internal.pageSize.getHeight() - 80 ? 44 : y;
    doc.setFont("helvetica", "bold");
    doc.setFontSize(11);
    doc.text(`${titulo} (${filas.length})`, margen, yy);
    if (!filas.length) {
      doc.setFont("helvetica", "normal");
      doc.setFontSize(9);
      doc.setTextColor(120);
      doc.text(vacio, margen, yy + 14);
      doc.setTextColor(0);
      (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable = { finalY: yy + 14 };
      return;
    }
    autoTable(doc, {
      startY: yy + 6,
      head: [cabeza],
      body: filas.map((f) => [f.codigo, f.imei, f.talla, f.nombre, f.extra ?? ""]),
      theme: "striped",
      styles: { fontSize: 8, cellPadding: 3 },
      headStyles: { fillColor: color },
      margin: { left: margen, right: margen },
    });
  };

  seccion("Verificadas", [5, 150, 105], d.verificadas, "Ninguna prenda verificada.");
  seccion("Agregadas al stock durante el conteo", [37, 99, 235], d.agregadas, "Ninguna.");
  seccion("Fuera de lugar", [220, 38, 38], d.fueraDeLugar, "Ninguna.");
  seccion(
    "Faltan en almacén (sobran en el sistema)",
    [217, 119, 6],
    d.faltan,
    "No falta ninguna prenda."
  );

  // Códigos que no existen (tabla distinta)
  {
    const last = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable;
    let y = (last?.finalY ?? 80) + 22;
    if (y > doc.internal.pageSize.getHeight() - 80) {
      doc.addPage();
      y = 44;
    }
    doc.setFont("helvetica", "bold");
    doc.setFontSize(11);
    doc.text(`No existen en el sistema (${d.noExisten.length})`, margen, y);
    if (!d.noExisten.length) {
      doc.setFont("helvetica", "normal");
      doc.setFontSize(9);
      doc.setTextColor(120);
      doc.text("Ninguno.", margen, y + 14);
      doc.setTextColor(0);
    } else {
      autoTable(doc, {
        startY: y + 6,
        head: [["Código escaneado", "Nota"]],
        body: d.noExisten.map((n) => [n.codigo, n.nota]),
        theme: "striped",
        styles: { fontSize: 8, cellPadding: 3 },
        headStyles: { fillColor: [100, 116, 139] },
        margin: { left: margen, right: margen },
      });
    }
  }

  const paginas = doc.getNumberOfPages();
  for (let i = 1; i <= paginas; i++) {
    doc.setPage(i);
    doc.setFontSize(8);
    doc.setTextColor(140);
    doc.text(`Página ${i} de ${paginas}`, ancho - margen, doc.internal.pageSize.getHeight() - 20, {
      align: "right",
    });
  }

  const f = new Date(ahora);
  const p = (n: number) => String(n).padStart(2, "0");
  doc.save(`conteo-almacen-${f.getFullYear()}${p(f.getMonth() + 1)}${p(f.getDate())}-${p(f.getHours())}${p(f.getMinutes())}.pdf`);
}
