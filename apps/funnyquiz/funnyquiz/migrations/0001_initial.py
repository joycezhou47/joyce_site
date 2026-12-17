from django.db import migrations, models
import django.db.models.deletion


class Migration(migrations.Migration):

    initial = True

    dependencies = []

    operations = [
        migrations.CreateModel(
            name="Quiz",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("QuizName", models.CharField(max_length=50)),
                ("QuizUrl", models.CharField(max_length=200, unique=True)),
                ("UseStandardWelcomePage", models.BooleanField(default=True)),
                ("WelcomeMessage", models.CharField(max_length=200)),
                ("WelcomeImage", models.FileField(blank=True, null=True, upload_to="")),
                ("UseStandardResultPage", models.BooleanField(default=True)),
                ("CreatedTime", models.DateField()),
            ],
        ),
        migrations.CreateModel(
            name="Question",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("QuestionText", models.CharField(max_length=200)),
                ("QuestionImage", models.FileField(blank=True, null=True, upload_to="")),
                ("Quiz", models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, to="funnyquiz.quiz")),
            ],
        ),
        migrations.CreateModel(
            name="Answer",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("AnswerText", models.CharField(max_length=100)),
                ("AnswerImg", models.FileField(blank=True, null=True, upload_to="")),
                ("IsCorrectAnswer", models.BooleanField(default=False)),
                ("ParentQuestion", models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, to="funnyquiz.question")),
            ],
        ),
        migrations.CreateModel(
            name="Quizstate",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("VisitorCount", models.IntegerField(default=0)),
                ("CompletionCount", models.IntegerField(default=0)),
                ("AvgCorrecteness", models.FloatField(default=0.0)),
                ("StdDev", models.FloatField(default=0.0)),
                ("Quiz", models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, to="funnyquiz.quiz")),
            ],
        ),
    ]
