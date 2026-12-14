# DSBench Modeling 竞赛示例

每场竞赛的工作区都有 `data/train.csv`、`data/test.csv` 和一份提交样例。DSBench 重新划分了训练集和测试集，但保留了 Kaggle 原始样例。生成 `submission.csv` 时，从样例读取表头，从当前测试集读取标识符和行序。

以下片段展示三场竞赛的提交文件开头。表头和前两行标识符取自[当前数据版本](https://huggingface.co/datasets/liqiang888/DSBench/tree/1196d6553ec200e1262841efc89cda5954ffe89f/data_modeling)，预测值仅作格式示范。完整提交需要覆盖测试集的全部记录。

## 乘客是否生还 · `titanic`

用 712 名乘客的舱位、年龄、票价等信息和生还标签训练分类器，预测另外 179 名乘客是否生还。`Survived` 取 0 或 1，按准确率评分。

原样例 `data/gender_submission.csv` 有 418 行预测，前两个乘客编号是 892 和 893。当前 `data/test.csv` 的前两个编号是 710 和 440，因此提交应有 179 行预测，并按下面的顺序开头。

```csv
PassengerId,Survived
710,1
440,0
```

## 每小时的自行车租赁量 · `bike-sharing-demand`

根据日期、时段、工作日标记和天气等信息预测每小时的租车总量。训练集有 8,708 行，包含临时用户租车量 `casual`、注册用户租车量 `registered` 和两者之和 `count`。测试集没有这三列，预测时只能使用可获得的特征。

沿用 `data/sampleSubmission.csv` 的表头，为 2,178 个测试时段分别提交一个非负预测值。首列为时间戳，保留测试集行序。评分指标为均方根对数误差（RMSLE），越低越好。

```csv
datetime,count
2011-07-19 11:00:00,183
2012-01-16 06:00:00,34
```

## 同一样本的两个标签 · `playground-series-s3e18`

根据分子特征预测酶底物的分类标签。训练集有 11,870 行，给出 `EC1` 至 `EC6` 六个二元标签。题目只要求预测前两个标签，提交列与 `data/sample_submission.csv` 一致。

为 2,968 个测试样本各提交两个概率。两个标签可以同时为真，概率无需相加为 1。评分器分别计算两列的 ROC AUC，再取算术平均。

```csv
id,EC1,EC2
11988,0.87,0.64
13039,0.22,0.49
```
