const origin = "http://127.0.0.1:8787";
const response = await fetch(`${origin}/api/dev/seed`, {
  method: "POST",
  headers: { Origin: origin, "Content-Type": "application/json" },
  body: "{}",
});

if (!response.ok) throw new Error(`Local seed failed (${response.status})`);
console.log(await response.text());
