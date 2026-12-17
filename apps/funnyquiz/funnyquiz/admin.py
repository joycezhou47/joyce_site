from django.contrib import admin
from .models import Answer, Question, Quiz, Quizstate

admin.site.register(Quizstate)


class QuestionInline(admin.TabularInline):
    model = Question
    extra = 1


class AnswerInline(admin.TabularInline):
    model = Answer
    extra = 4


class QuizstateInline(admin.TabularInline):
    model = Quizstate
    extra = 0


class AnswerAdmin(admin.ModelAdmin):
    fields = ["ParentQuestion", "AnswerText", "AnswerImg", "IsCorrectAnswer"]
    list_display = ["AnswerText", "ParentQuestion", "IsCorrectAnswer"]
    list_filter = ["IsCorrectAnswer", "ParentQuestion"]
    search_fields = ["AnswerText"]


class QuestionAdmin(admin.ModelAdmin):
    inlines = [AnswerInline]
    list_filter = ["Quiz"]
    fields = ["Quiz", "QuestionText", "QuestionImage"]
    list_display = ["QuestionText", "Quiz"]
    search_fields = ["QuestionText"]


class QuizAdmin(admin.ModelAdmin):
    fieldsets = [
        ("Quiz Information", {"fields": ["QuizName", "QuizUrl", "WelcomeMessage"]}),
        ("If Standard", {"fields": ["UseStandardWelcomePage", "UseStandardResultPage"]}),
        ("Image", {"fields": ["WelcomeImage"]}),
        ("Time", {"fields": ["CreatedTime"]}),
    ]
    inlines = [QuestionInline, QuizstateInline]
    list_display = ["QuizName", "QuizUrl", "UseStandardWelcomePage", "UseStandardResultPage"]
    search_fields = ["QuizName"]


admin.site.register(Quiz, QuizAdmin)
admin.site.register(Question, QuestionAdmin)
admin.site.register(Answer, AnswerAdmin)
