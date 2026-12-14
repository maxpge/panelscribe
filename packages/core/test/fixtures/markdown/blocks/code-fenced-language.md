```r
library(survival)
fit <- coxph(Surv(time, status) ~ group, data = mice)
```
