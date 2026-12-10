# InfiAgent-DABench 题目示例

公开开发集用 `concepts` 标注每道题涉及的分析方法，共有 7 类，同一道题可以有多个标签。下面 5 道原题覆盖全部 7 类，也覆盖了 `easy`、`medium`、`hard` 三档难度。题意和计算约束用中文转述，参考回答按开发集的公开标签和题面格式展示。[上游开发集](https://github.com/InfiAgent/InfiAgent/tree/3d6c4a70198e0a41fadf539f5b43c88b8c1a2d9c/examples/DA-Agent/data)

### #58 · 比较两列的缺失率

`easy` · 数据预处理、描述性统计 · `estimated_numbers.csv`

分别计算 `No. of cases_min` 和 `No. of deaths_max` 两列的缺失值占比。每列各返回一个百分数，取值范围为 0 到 100，保留两位小数。

参考回答：`@percentage_cases_min[36.45] @percentage_deaths_max[38.79]`

### #10 · 判断股票成交量是否服从正态分布

`easy` · 分布分析 · `GODREJIND.csv`

用 SciPy 的 Shapiro–Wilk 检验分析 `Total Traded Quantity` 列，显著性水平取 0.05。按题目约定，若拒绝正态性假设则回答 `no`，否则回答 `yes`。

参考回答：`@is_normal[no]`

### #5 · 构造家庭规模特征并分析它与票价的关系

`medium` · 特征工程、相关性分析 · `test_ave.csv`

逐行将 `SibSp` 与 `Parch` 相加得到 `FamilySize`，再计算它与 `Fare` 的 Pearson 相关系数。题目要求直接使用原始数据，不做额外清洗，结果保留两位小数。

参考回答：`@correlation_coefficient[0.21]`

### #35 · 用 Z 分数剔除异常值

`medium` · 异常值检测、数据预处理 · `imp.score.ldlr.metabolome.csv`

对 `row retention time` 列计算 Z 分数，删除分数严格小于 −3 或严格大于 3 的观测，返回删除的数量。

参考回答：`@removed_outliers_count[0]`

### #23 · 用上一年的就业水平预测下一年

`hard` · 机器学习、描述性统计 · `unemployement_industry.csv`

用 2019 年 3 月的就业水平预测 2020 年 3 月的就业水平。按 70% 训练、30% 测试划分数据，随机种子设为 42。拟合一元线性回归，在测试集上计算均方误差（MSE），保留两位小数。

参考回答：`@Mean_Squared_Error[11439.60]`
