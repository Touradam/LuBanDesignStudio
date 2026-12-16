import type { Metadata } from "next";
import "@fontsource-variable/inter/index.css";
import "./studio.css";
import "./sketch.css";
import "./extrude.css";

export const metadata: Metadata = {
  title: "Lu Ban | Design Studio",
  description: "A local parametric solid modeling workspace.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="en"><body>{children}</body></html>;
}
