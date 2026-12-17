from django.db import models


class Quiz(models.Model):
    QuizName = models.CharField(max_length=50)
    QuizUrl = models.CharField(max_length=200, unique=True)
    UseStandardWelcomePage = models.BooleanField(default=True)
    WelcomeMessage = models.CharField(max_length=200)
    WelcomeImage = models.FileField(null=True, blank=True)
    UseStandardResultPage = models.BooleanField(default=True)
    CreatedTime = models.DateField()

    def __str__(self):
        return f"{self.pk} - {self.QuizName}"


class Question(models.Model):
    Quiz = models.ForeignKey(Quiz, on_delete=models.CASCADE)
    QuestionText = models.CharField(max_length=200)
    QuestionImage = models.FileField(null=True, blank=True)

    def __str__(self):
        return f"{self.pk} - {self.QuestionText}"


class Answer(models.Model):
    ParentQuestion = models.ForeignKey(Question, on_delete=models.CASCADE)
    AnswerText = models.CharField(max_length=100)
    AnswerImg = models.FileField(null=True, blank=True)
    IsCorrectAnswer = models.BooleanField(default=False)

    def __str__(self):
        return self.AnswerText


class Quizstate(models.Model):
    Quiz = models.ForeignKey(Quiz, on_delete=models.CASCADE)
    VisitorCount = models.IntegerField(default=0)
    CompletionCount = models.IntegerField(default=0)
    AvgCorrecteness = models.FloatField(default=0.0)
    StdDev = models.FloatField(default=0.0)

    def __str__(self):
        return f"State for {self.Quiz}"
