const mascot = `                        :::.::        ::.:::
                      ::::::::::    ::::::::::
                     :::::::::::    :::::::::::
                   ::::::::::::      ::::::::::::
                  :::::::::::          :::::::::::
                ::::::::::::            :::::::::::.
               :::::::::::               ::::::::::::
        ::::::::::::::::::::::::::::::::::::::::::::::::::::
       ::::::::::::::::::::::::::::::::::::::::::::::::::::::
       ::::::::::::::::::::::::::::::::::::::::::::::::::::::
       ::--::::::::::::::::::::::::::::::::::::::::::::::::::
         -:--:::::::::::::::::::::::::::::::::::::::::::::
          :::::::::::::::=%@#:::::::::-%@%::::::::::::::::
          ::::::::::::::-#+@@%::::::::%=%@%:::::::::::::::
       :::::::::::::::::-%@@@@::::::::@@@@%::::::::::::::::::
     :::::::::::::::::::-%@@@%::::::::%@@@%::::::::::::::::::::
   ::::::::::-::::::::::-@@@@@::::::::@@@@%:::::::::::-:::::::::
  ::::::::::::-::::::::::-%@%:::::::::-%@%:::::::::::-:::::::::::
  :::::::::::::-::::::::::::::::::::::::::::::::::::-:::::::::::::
  :::::::::::::-::::::::::::::::::::::::::::::::::::-::::::::::::
   :----::::::---:::::::::::::::::::::::::::::::::::---::::::--::
    ::------------:::::::::::::::::::::::::::::::::-----------:
       -----  :-----::::::::::::::::::::::::::::::---: ------
               ::----------------------------::-----:
                 -:------------------------------:-
                :::::::--------------:------::::::::
               :::::::::::----:      ::--:::::::::::
                :-::::::::----        :----:::::::::
                 -----------            ----------=`;

export function printDevelopmentBanner(origin: string): void {
  const art = mascot.split("\n");
  const footer = ["SepetKit · Local development", origin];
  if (!process.stdout.isTTY) {
    process.stdout.write(`${mascot}\n\n${footer.join("\n")}\n`);
    return;
  }
  const columns = process.stdout.columns;
  const rows = process.stdout.rows;
  const artWidth = Math.max(...art.map(line => line.length));
  const left = " ".repeat(Math.max(0, Math.floor((columns - artWidth) / 2)));
  const lines = [
    ...art.map(line => left + line),
    "",
    ...footer.map(line => " ".repeat(Math.max(0, Math.floor((columns - line.length) / 2))) + line),
  ];
  const top = Math.max(0, Math.floor((rows - lines.length - 1) / 2));
  const bottom = Math.max(0, rows - top - lines.length - 1);
  process.stdout.write(`\u001b[2J\u001b[H${"\n".repeat(top)}${lines.join("\n")}\n${"\n".repeat(bottom)}`);
}

export function startDevelopmentSpinner(): () => void {
  if (!process.stdout.isTTY) return () => {};
  const frames = ["|", "/", "-", "\\"];
  let frame = 0;
  let stopped = false;
  let row = 1;
  const draw = (): void => {
    const label = `${frames[frame++ % frames.length]} Starting local development...`;
    row = Math.max(1, Math.floor(process.stdout.rows / 2));
    const column = Math.max(1, Math.floor((process.stdout.columns - label.length) / 2) + 1);
    process.stdout.write(`\u001b[${row};1H\u001b[2K\u001b[${row};${column}H${label}`);
  };
  process.stdout.write("\u001b[3J\u001b[2J\u001b[H");
  draw();
  const timer = setInterval(draw, 100);
  timer.unref();
  return () => {
    if (stopped) return;
    stopped = true;
    clearInterval(timer);
    process.stdout.write(`\u001b[${row};1H\u001b[2K\u001b[H`);
  };
}
