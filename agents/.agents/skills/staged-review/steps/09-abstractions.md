# Step 9: Abstractions and module boundaries

**Applies when:** the change adds or changes a class, an interface, a module boundary, how a group
of functions shares state, or state or facts that several modules must agree on.

- **Classes without a reason.** Prefer a function when a method needs neither instance state nor
  a class contract.
- **State without a class.** Group functions in a class when they share responsibility for a
  dependency or its lifetime, such as an engine or client they all reach for as a global.
- **Forwarding layers.** A class whose methods only call module functions writes each operation
  two or three times: the function, the interface signature and the pass-through. Keep it only
  if it owns a real boundary, such as a public API or a dependency's lifetime. Otherwise make the
  real work the methods, or drop the class.
- **Interfaces.** Use the language's explicit interface mechanism for a contract the project owns
  and implements by declaration, and structural typing for a loose or external contract. For
  example, in Python, an abstract base class versus a `Protocol`.
- **Alternate constructors.** Keep a factory, such as a `from_row` class method, when it
  centralizes conversion or validation that callers would otherwise repeat.
- **Wrong layer and grab bags.** Web or UI concerns leaking into domain modules, domain rules in
  controllers or views, and modules mixing unrelated jobs.
- **Implicit state machines.** Plain maps or objects with several interacting flags where an
  explicit state or tagged union belongs.
- **Knowledge spread and cycles.** The same fact, such as provider names, finish reasons or route
  shapes, repeated across many modules so one change edits everywhere, and inverted dependency
  direction or module cycles.

Only propose a new abstraction when concrete pressure exists now. Look at how later PRs in the
stack use the code before recommending a change; if the decision belongs to a later PR, say so
and point at it.
