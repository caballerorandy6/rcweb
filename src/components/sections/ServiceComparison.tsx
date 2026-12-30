import type { ServicePageCopy } from "@/lib/data";

type Props = { comparison: NonNullable<ServicePageCopy["comparison"]> };

/** Side-by-side table of two ways to buy a service */
export default function ServiceComparison({ comparison }: Props) {
  return (
    <section className="py-20 sm:py-28">
      <div className="mx-auto max-w-7xl px-6 lg:px-8">
        <div className="mx-auto max-w-3xl">
          <h2 id="comparison" className="text-3xl tracking-tight text-white sm:text-4xl font-iceland text-center text-balance mb-12">
            {comparison.title}
          </h2>
          <table aria-labelledby="comparison" className="w-full table-fixed border-collapse text-left font-inter text-sm sm:text-base">
            <thead>
              <tr className="border-b border-gold/40">
                <td className="w-[27%] sm:w-1/4" />
                {comparison.columns.map((column) => (
                  <th key={column} scope="col" className="px-2 pb-4 align-bottom font-semibold text-gold sm:px-4">
                    {column}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {comparison.rows.map((row) => (
                <tr key={row.label} className="border-b border-white/10">
                  <th scope="row" className="py-4 pr-2 align-top font-semibold text-white wrap-break-word">
                    {row.label}
                  </th>
                  {row.values.map((value, index) => (
                    <td key={comparison.columns[index]} className="px-2 py-4 align-top leading-relaxed text-gray-300 sm:px-4">
                      {value}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
