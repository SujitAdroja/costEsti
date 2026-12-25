import { useEffect, useState } from "react";
import { io } from "socket.io-client";

export default function App() {
  const [products, setProducts] = useState([]);
  useEffect(() => {
    fetch("/products").then((r) => r.json()).then(setProducts);
    const s = io();
    s.on("product:updated", () => fetch("/products").then((r) => r.json()).then(setProducts));
    return () => s.disconnect();
  }, []);
  return <ul>{products.map((p) => <li key={p.id}>{p.name}</li>)}</ul>;
}
