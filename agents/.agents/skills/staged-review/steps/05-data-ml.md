# Step 5: Data and ML

**Applies when:** the change touches data pipelines, tabular transforms, feature engineering,
modeling, training, evaluation or local model inference. Skip changes that only call a hosted LLM
API.

Check the fundamentals and whether the stack fits the workload.

- **The right tool and runtime.** Match the stack to the workload instead of defaulting to habit.
  For example, DuckDB or Polars over pandas when the workload outgrows pandas, scikit-learn,
  LightGBM or XGBoost over PyTorch for straightforward tabular modeling, ONNX Runtime over full
  PyTorch at inference time when image size, cold start or CPU latency matters, and single-machine
  tools when data doesn't need distributed machinery.
- **Formulation and loss.** Model family and loss match the target and task. For example, L2 loss
  on counts, skewed positive values or heavy tails where Poisson, Tweedie, Huber or a log link
  belongs, unweighted loss or accuracy on imbalanced classes, or an objective misaligned with the
  downstream decision.
- **Leakage and evaluation.** Splits respect time or entity groups, features don't use data from
  after prediction time, preprocessing and target stats are fit on the training split only, the
  test set isn't used for tuning or early stopping, and duplicate rows don't cross splits. Flag a
  claimed improvement that lacks a comparison against the current model or a simple baseline on
  the same split.
- **Data integrity.** Joins that silently fan out on duplicate keys or drop null keys, implicit
  sentinel values, timezone or date-boundary drift, and missing random seeds or stable ordering
  where reproducibility matters.
- **Training and serving parity.** Feature transforms or preprocessing duplicated differently
  between training and inference, or unpinned model artifacts.

Arguments about speed or vectorization alone belong to the performance lens, and replacing
hand-rolled code with a library belongs to the existing tools lens. Match rigor to the stakes: an
exploratory notebook isn't a production pipeline.
